import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { create } from "zustand";
import { api, type Entry, type GitInfo } from "./api";
import { matchesFilters, parseQuery } from "./query";
import { sortEntries } from "./format";
import { dirname } from "./path";
import { isSettings, isVirtual, tagName, useActiveTab, useStore } from "./store";
import { ignore } from "./log";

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

/**
 * One run of `fn` per key at a time; calls during a run share a single follow-up run, so
 * bursts coalesce while each caller still gets a result from a run that began after its call.
 */
function coalesced<T>(fn: (key: string) => Promise<T>) {
  const slots = new Map<string, { run: Promise<T>; again?: Promise<T> }>();
  const start = (key: string) => {
    const slot: { run: Promise<T>; again?: Promise<T> } = {
      run: fn(key).finally(() => slots.get(key) === slot && slots.delete(key)),
    };
    slots.set(key, slot);
    return slot.run;
  };
  return (key: string): Promise<T> => {
    const slot = slots.get(key);
    return slot ? (slot.again ??= slot.run.then(() => start(key))) : start(key);
  };
}

/** Reloads the listing; keeps the old entries on screen until the new ones land. */
const reloadPath = coalesced((path) => load(path));
export const reload = (path = useListing.getState().path) => reloadPath(path);

const sameEntry = (a: Entry, b: Entry) =>
  (Object.keys({ ...a, ...b }) as (keyof Entry)[]).every((k) =>
    k === "tags" ? JSON.stringify(a.tags) === JSON.stringify(b.tags) : a[k] === b[k],
  );

/** Reuses unchanged entries from the previous listing so memoized rows skip re-rendering. */
export function reuseEntries(prev: Entry[], next: Entry[]): Entry[] {
  const old = new Map(prev.map((e) => [e.path, e]));
  const merged = next.map((e) => {
    const o = old.get(e.path);
    return o && sameEntry(o, e) ? o : e;
  });
  return merged.length === prev.length && merged.every((e, i) => e === prev[i]) ? prev : merged;
}

/** Repository status can take seconds in huge repos, so bursts of reloads share one follow-up too. */
const gitInfo = coalesced((path) => api.gitInfo(path).catch(() => null));

async function load(path: string) {
  // Git status can take a while in big repositories; the listing doesn't wait for it.
  const tag = tagName(path);
  const git = tag === undefined ? gitInfo(path) : Promise.resolve(null);
  try {
    const listed = tag === undefined ? await api.listDir(path) : await api.taggedFiles(tag);
    const prev = useListing.getState();
    if (prev.path !== path) return;
    const all = reuseEntries(prev.all, listed);
    if (all !== prev.all || prev.error || prev.loading) {
      useListing.setState({ all, entries: all === prev.all ? prev.entries : visible(all), error: null, loading: false });
    }
    // Drop selected and cut paths here that no longer exist (deleted or renamed elsewhere).
    const names = new Set(all.map((e) => e.path));
    const { selection, select, cut, renaming, set } = useStore.getState();
    if (selection.some((p) => !names.has(p))) select(selection.filter((p) => names.has(p)));
    // A row being renamed is gone (deleted, or a tag view that dropped it): release the keyboard.
    if (renaming && !names.has(renaming)) set({ renaming: null });
    const gone = (p: string) => dirname(p) === path && !names.has(p);
    if (cut?.some(gone)) {
      const kept = cut.filter((p) => !gone(p));
      set({ cut: kept.length ? kept : null });
    }
  } catch (e) {
    if (useListing.getState().path === path) {
      useListing.setState({ all: [], entries: [], git: null, error: String(e), loading: false });
      useStore.getState().set({ selection: [], anchor: null, renaming: null });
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
    if (!path || isSettings(path)) return;
    // Per-child git badges belong to the old folder; the branch chip can stay until the new status lands.
    useListing.setState(({ git }) => ({ path, loading: true, error: null, git: git && { ...git, status: {} } }));
    void reload(path);
    if (!isVirtual(path)) void api.watch(path).catch(ignore("watch"));
    const unlisten = listen("fs-change", () => void reload(path));
    return () => {
      void unlisten.then((f) => f());
    };
  }, [path]);

  useEffect(() => {
    useListing.setState((s) => ({ entries: visible(s.all) }));
  }, [showHidden, sort, filter, foldersFirst]);
}
