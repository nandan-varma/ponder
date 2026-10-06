import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { create } from "zustand";
import { api, type Entry, type GitInfo } from "./api";
import { matchesFilters, parseQuery } from "./query";
import { sortEntries } from "./format";
import { dirname } from "./path";
import { useActiveTab, useStore } from "./store";

interface Listing {
  path: string;
  /** Sorted and filtered, in display order. */
  entries: Entry[];
  git: GitInfo | null;
  error: string | null;
  loading: boolean;
}

export const useListing = create<Listing & { all: Entry[] }>(() => ({
  path: "",
  all: [],
  entries: [],
  git: null,
  error: null,
  loading: true,
}));

const visible = (all: Entry[]) => {
  const { showHidden, sort, filter, foldersFirst } = useStore.getState();
  const { text, filters, filtered } = parseQuery(filter);
  const q = text.toLowerCase();
  const now = Date.now();
  const shown = all.filter(
    (e) =>
      (showHidden || !e.hidden) &&
      (!q || e.name.toLowerCase().includes(q)) &&
      (!filtered || matchesFilters(e, filters, now)),
  );
  return sortEntries(shown, sort, foldersFirst);
};

/** One load per folder at a time; calls during it share a single follow-up load. */
const inflight = new Map<string, { run: Promise<void>; again?: Promise<void> }>();

function start(path: string) {
  const slot: { run: Promise<void>; again?: Promise<void> } = {
    run: load(path).finally(() => inflight.get(path) === slot && inflight.delete(path)),
  };
  inflight.set(path, slot);
  return slot.run;
}

/**
 * Reloads the listing; keeps the old entries on screen until the new ones land.
 * Bursts of fs-change events coalesce instead of queueing a listing per event,
 * and the returned promise still settles only after a load that began after the call.
 */
export function reload(path = useListing.getState().path): Promise<void> {
  const slot = inflight.get(path);
  if (!slot) return start(path);
  return (slot.again ??= slot.run.then(() => start(path)));
}

const sameEntry = (a: Entry, b: Entry) => (Object.keys(a) as (keyof Entry)[]).every((k) => a[k] === b[k]);

/** Reuses unchanged entries from the previous listing so memoized rows skip re-rendering. */
export function reuseEntries(prev: Entry[], next: Entry[]): Entry[] {
  const old = new Map(prev.map((e) => [e.path, e]));
  const merged = next.map((e) => {
    const o = old.get(e.path);
    return o && sameEntry(o, e) ? o : e;
  });
  return merged.length === prev.length && merged.every((e, i) => e === prev[i]) ? prev : merged;
}

/**
 * Repository status can take seconds in huge repos. While one runs, bursts of reloads share
 * a single follow-up instead of queueing a status per change; the follow-up sees the latest state.
 */
const gitPending = new Map<string, { run: Promise<GitInfo | null>; again?: Promise<GitInfo | null> }>();
function gitInfo(path: string): Promise<GitInfo | null> {
  const slot = gitPending.get(path);
  if (slot) return (slot.again ??= slot.run.then(() => startGit(path)));
  return startGit(path);
}
function startGit(path: string) {
  const slot: { run: Promise<GitInfo | null>; again?: Promise<GitInfo | null> } = {
    run: api
      .gitInfo(path)
      .catch(() => null)
      .finally(() => gitPending.get(path) === slot && gitPending.delete(path)),
  };
  gitPending.set(path, slot);
  return slot.run;
}

async function load(path: string) {
  // Git status can take a while in big repositories; the listing doesn't wait for it.
  const git = gitInfo(path);
  try {
    const listed = await api.listDir(path);
    const prev = useListing.getState();
    if (prev.path !== path) return;
    const all = reuseEntries(prev.all, listed);
    if (all !== prev.all || prev.error || prev.loading) {
      useListing.setState({ all, entries: all === prev.all ? prev.entries : visible(all), error: null, loading: false });
    }
    // Drop selected and cut paths here that no longer exist (deleted or renamed elsewhere).
    const names = new Set(all.map((e) => e.path));
    const { selection, select, cut, set } = useStore.getState();
    if (selection.some((p) => !names.has(p))) select(selection.filter((p) => names.has(p)));
    const gone = (p: string) => dirname(p) === path && !names.has(p);
    if (cut?.some(gone)) {
      const kept = cut.filter((p) => !gone(p));
      set({ cut: kept.length ? kept : null });
    }
  } catch (e) {
    if (useListing.getState().path === path) {
      useListing.setState({ all: [], entries: [], git: null, error: String(e), loading: false });
    }
  }
  const info = await git;
  const cur = useListing.getState();
  if (cur.path === path && JSON.stringify(info) !== JSON.stringify(cur.git)) useListing.setState({ git: info });
}

/** Keeps `useListing` in sync with the active tab's folder and the filesystem. */
export function useDirectorySync() {
  const tab = useActiveTab();
  const path = tab?.path;
  const showHidden = useStore((s) => s.showHidden);
  const sort = useStore((s) => s.sort);
  const foldersFirst = useStore((s) => s.foldersFirst);
  const filter = useStore((s) => s.filter);

  useEffect(() => {
    if (!path) return;
    // Per-child git badges belong to the old folder; the branch chip can stay until the new status lands.
    useListing.setState(({ git }) => ({ path, loading: true, error: null, git: git && { ...git, status: {} } }));
    void reload(path);
    const id = "main";
    void api.watch(id, path).catch(() => {});
    const unlisten = listen<string>("fs-change", (e) => e.payload === id && void reload(path));
    return () => {
      void unlisten.then((f) => f());
      void api.unwatch(id).catch(() => {});
    };
  }, [path]);

  useEffect(() => {
    useListing.setState((s) => ({ entries: visible(s.all) }));
  }, [showHidden, sort, filter, foldersFirst]);
}
