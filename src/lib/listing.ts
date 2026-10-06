import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { create } from "zustand";
import { api, type Entry, type GitInfo } from "./api";
import { sortEntries } from "./format";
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
  const q = filter.trim().toLowerCase();
  const shown = all.filter((e) => (showHidden || !e.hidden) && (!q || e.name.toLowerCase().includes(q)));
  return sortEntries(shown, sort, foldersFirst);
};

/** Reloads the listing; keeps the old entries on screen until the new ones land. */
export async function reload(path = useListing.getState().path) {
  try {
    const [all, git] = await Promise.all([api.listDir(path), api.gitInfo(path).catch(() => null)]);
    if (useListing.getState().path !== path) return;
    useListing.setState({ all, entries: visible(all), git, error: null, loading: false });
    // Drop selected paths that no longer exist (deleted or renamed elsewhere).
    const names = new Set(all.map((e) => e.path));
    const { selection, select } = useStore.getState();
    if (selection.some((p) => !names.has(p))) select(selection.filter((p) => names.has(p)));
  } catch (e) {
    if (useListing.getState().path === path) {
      useListing.setState({ all: [], entries: [], git: null, error: String(e), loading: false });
    }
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

  useEffect(() => {
    if (!path) return;
    useListing.setState({ path, loading: true, error: null });
    void reload(path);
    const id = "main";
    void api.watch(id, path).catch(() => {});
    const unlisten = listen<string>("fs-change", (e) => e.payload === id && void reload(path));
    return () => {
      void unlisten.then((f) => f());
    };
  }, [path]);

  useEffect(() => {
    useListing.setState((s) => ({ entries: visible(s.all) }));
  }, [showHidden, sort, filter, foldersFirst]);
}
