import { listen } from "@tauri-apps/api/event";
import { useEffect, useLayoutEffect } from "react";
import { create } from "zustand";
import { api, type Entry, type GitInfo } from "./api";
import type { FsChange } from "./bindings/FsChange";
import { matchesFilters, parseQuery } from "./query";
import { sortEntries } from "./format";
import { ancestors, basename, dirname } from "./path";
import { isSettings, isVirtual, tagName, useActiveTab, useStore } from "./store";
import { log, quiet } from "./log";
import { cachedListing, forgetListing, rememberListing } from "./listingCache";
import { scrollKey, scrollMark } from "./scrollMemory";
import { forgetVisit } from "./visits";
import { toast } from "./toast";

interface Listing {
  path: string;
  /** Everything in the folder (hidden included), sorted once per listing or sort change. */
  all: Entry[];
  /** `all` narrowed by the view settings and the filter; filtered per keystroke, order kept. */
  entries: Entry[];
  git: GitInfo | null;
  error: string | null;
  loading: boolean;
}

export const useListing = create<Listing>(() => ({
  path: "",
  all: [],
  entries: [],
  git: null,
  error: null,
  loading: true,
}));

const sortKey = () => {
  const { sort, foldersFirst } = useStore.getState();
  return `${sort.key}:${sort.asc ? "a" : "d"}:${foldersFirst ? "f" : "n"}`;
};

const sorted = (all: Entry[]) => {
  const { sort, foldersFirst } = useStore.getState();
  return sortEntries(all, sort, foldersFirst);
};

/** The rows the view shows: hidden files and the filter applied, order untouched (already sorted). */
const filterEntries = (all: Entry[]) => {
  const { showHidden, filter } = useStore.getState();
  const { text, filters, filtered } = parseQuery(filter);
  const q = text.toLowerCase();
  const now = Date.now();
  return all.filter(
    (e) =>
      (showHidden || !e.hidden) &&
      (!q || e.name.toLowerCase().includes(q)) &&
      (!filtered || matchesFilters(e, filters, now)),
  );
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
const gitInfo = coalesced(async (path) => {
  const started = performance.now();
  const info = await api.gitInfo(path).catch(() => null);
  const ms = Math.round(performance.now() - started);
  if (ms > 300) log.info(`git_info ${path} ${ms}ms`);
  return info;
});

/** Drops selected, cut and renamed paths that are no longer in the listing. */
function dropMissing(all: Entry[]) {
  const names = new Set(all.map((e) => e.path));
  const { selection, select, cut, renaming, set } = useStore.getState();
  if (selection.some((p) => !names.has(p))) select(selection.filter((p) => names.has(p)));
  // A row being renamed is gone (deleted, or a tag view that dropped it): release the keyboard.
  if (renaming && !names.has(renaming)) set({ renaming: null });
  const dir = useListing.getState().path;
  const gone = (p: string) => dirname(p) === dir && !names.has(p);
  if (cut?.some(gone)) {
    const kept = cut.filter((p) => !gone(p));
    set({ cut: kept.length ? kept : null });
  }
}

/** A filter or a hidden-file toggle that hides selected rows drops them, like a deletion would. */
function pruneSelection() {
  const { entries } = useListing.getState();
  const { selection, anchor, select } = useStore.getState();
  if (!selection.length) return;
  const shown = new Set(entries.map((e) => e.path));
  const kept = selection.filter((p) => shown.has(p));
  if (kept.length === selection.length) return;
  select(kept, anchor && kept.includes(anchor) ? anchor : (kept.at(-1) ?? null));
}

/** Returning to a folder reselects the row the cursor was on, unless something is already selected. */
function restoreCursor(path: string) {
  const cursor = scrollMark(scrollKey("list", path))?.cursor ?? scrollMark(scrollKey("grid", path))?.cursor;
  const { selection, filter, select } = useStore.getState();
  if (!cursor || filter || selection.length) return;
  if (useListing.getState().entries.some((e) => e.path === cursor)) select([cursor], cursor);
}

/** Paths already repaired, so a vanished folder doesn't bounce around on every reload. */
const repaired = new Set<string>();
const DEAD = /no such file or directory|not a directory|ENOENT|ENOTDIR/i;

/**
 * A listed folder or its parent vanished: forget its rank, and move the tab that was showing
 * it to the nearest ancestor that still exists (or Home), once.
 */
async function repairDeadPath(path: string) {
  if (repaired.has(path)) return;
  repaired.add(path);
  const { visits, tabs, activeId, home, set } = useStore.getState();
  if (visits[path]) set({ visits: forgetVisit(visits, path) });
  forgetListing(path);
  if (tabs.find((t) => t.id === activeId)?.path !== path) return;
  let target = home && home !== path ? home : "/";
  // Nearest first: walking up from a deleted deep folder lands as close to it as possible.
  for (const p of ancestors(path).slice(0, -1).reverse()) {
    if (await api.stat(p).then(() => true, () => false)) {
      target = p;
      break;
    }
  }
  if (useStore.getState().tabs.find((t) => t.id === activeId)?.path !== path) return;
  set({ tabs: useStore.getState().tabs.map((t) => (t.id === activeId ? { ...t, path: target } : t)), filter: "" });
  useStore.getState().select([]);
  toast(`“${basename(path)}” is gone — showing ${target === home ? "Home" : basename(target)}`, "error");
}

async function load(path: string) {
  // Navigation can overtake a queued reload; never list a folder nothing is showing.
  if (useListing.getState().path !== path) return;
  // Git status can take a while in big repositories; the listing doesn't wait for it.
  const tag = tagName(path);
  const started = performance.now();
  const git = tag === undefined ? gitInfo(path) : Promise.resolve(null);
  try {
    const listed = tag === undefined ? await api.listDir(path) : await api.taggedFiles(tag);
    const ms = Math.round(performance.now() - started);
    const line = `list ${path} ${listed.length} entries ${ms}ms`;
    if (ms > 200) log.info(line);
    else log.debug(line);
    const prev = useListing.getState();
    if (prev.path !== path) return;
    const reused = reuseEntries(prev.all, listed);
    const unchanged = reused === prev.all && !prev.error && !prev.loading;
    if (!unchanged) {
      const all = sorted(reused);
      useListing.setState({ all, entries: filterEntries(all), error: null, loading: false });
      dropMissing(all);
      restoreCursor(path);
    }
    const cur = useListing.getState();
    rememberListing({ path, entries: cur.all, git: cur.git, sortKey: sortKey() });
  } catch (e) {
    const message = String(e);
    const cur = useListing.getState();
    if (cur.path !== path) return;
    // A transient failure keeps what's on screen (and the selection); a folder with nothing to
    // show gets the full-page notice instead.
    const kept = cur.all.length > 0;
    useListing.setState({ error: message, loading: false, git: null, ...(kept ? {} : { all: [], entries: [] }) });
    if (!kept) useStore.getState().set({ selection: [], anchor: null, renaming: null });
    if (DEAD.test(message) && !isVirtual(path)) void repairDeadPath(path);
  }
  const info = await git;
  const cur = useListing.getState();
  if (cur.path === path && !cur.error && JSON.stringify(info) !== JSON.stringify(cur.git)) {
    useListing.setState({ git: info });
    rememberListing({ path, entries: cur.all, git: info, sortKey: sortKey() });
  }
}

/** Keeps `useListing` in sync with the active tab's folder and the filesystem. */
export function useDirectorySync() {
  const tab = useActiveTab();
  const path = tab?.path;
  const showHidden = useStore((s) => s.showHidden);
  const sort = useStore((s) => s.sort);
  const foldersFirst = useStore((s) => s.foldersFirst);
  const filter = useStore((s) => s.filter);

  // Primed before paint, so a cached folder shows its rows in the frame the tab changes and a
  // new one never shows the previous folder's rows (not even for a frame).
  useLayoutEffect(() => {
    if (!path || isSettings(path)) return;
    const prev = useListing.getState();
    if (prev.path && prev.path !== path && !prev.loading && !prev.error) {
      rememberListing({ path: prev.path, entries: prev.all, git: prev.git, sortKey: sortKey() });
    }
    const hit = cachedListing(path);
    const all = hit ? (hit.sortKey === sortKey() ? hit.entries : sorted(hit.entries)) : [];
    // The branch belongs to the folder just left; it shows (faded in) only when this one has its own.
    useListing.setState({
      path,
      all,
      entries: hit ? filterEntries(all) : [],
      git: hit?.git ?? null,
      error: null,
      loading: !hit,
    });
    if (hit) restoreCursor(path);
    void reload(path);
    if (!isVirtual(path)) void api.watch(path).catch(quiet);
    const unlisten = listen<FsChange>("fs-change", ({ payload }) => {
      // The watcher names the folder it watched; a stale event mustn't refresh another folder.
      if (payload?.path === path) void reload(path);
    });
    return () => void unlisten.then((f) => f());
  }, [path]);

  // A sort re-orders once; a keystroke only filters, and filtering keeps the order.
  useEffect(() => {
    useListing.setState((s) => {
      const all = sortEntries(s.all, sort, foldersFirst);
      return { all, entries: filterEntries(all) };
    });
    pruneSelection();
  }, [sort, foldersFirst]);

  useEffect(() => {
    useListing.setState((s) => ({ entries: filterEntries(s.all) }));
    pruneSelection();
  }, [showHidden, filter]);
}
