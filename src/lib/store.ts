import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Sort } from "./format";

export interface Tab {
  id: string;
  path: string;
  back: string[];
  forward: string[];
}

export type View = "list" | "grid";

interface State {
  home: string;
  tabs: Tab[];
  activeId: string;
  /** Paths selected in the active tab. */
  selection: string[];
  /** Selection origin for shift-extension. */
  anchor: string | null;
  renaming: string | null;
  /** Paths cut with ⌘X, moved on the next paste. */
  cut: string[] | null;
  showHidden: boolean;
  view: View;
  sort: Sort;
  previewOpen: boolean;
  terminalOpen: boolean;
  paletteOpen: false | "files" | "commands";
  sidebarWidth: number;
  /** Narrows the current folder's listing; cleared on navigation. */
  filter: string;
  pinned: string[];
  /** Most recently visited folders, newest first. */
  recent: string[];
}

interface Actions {
  init(home: string): void;
  navigate(path: string, select?: string): void;
  back(): void;
  forward(): void;
  newTab(path?: string): void;
  closeTab(id?: string): void;
  selectTab(id: string): void;
  cycleTab(delta: number): void;
  select(paths: string[], anchor?: string | null): void;
  set(patch: Partial<State>): void;
  toggle(key: "showHidden" | "previewOpen" | "terminalOpen"): void;
  togglePin(path: string): void;
}

const RECENT_LIMIT = 8;
const uid = () => crypto.randomUUID();
const newTab = (path: string): Tab => ({ id: uid(), path, back: [], forward: [] });

export const useStore = create<State & Actions>()(
  persist(
    (set, get) => {
      const active = () => get().tabs.find((t) => t.id === get().activeId);
      const patchActive = (patch: Partial<Tab>) =>
        set((s) => ({ tabs: s.tabs.map((t) => (t.id === s.activeId ? { ...t, ...patch } : t)) }));
      const resetSelection = (select?: string) =>
        set({ selection: select ? [select] : [], anchor: select ?? null, renaming: null, filter: "" });
      const visit = (path: string) =>
        set((s) => ({ recent: [path, ...s.recent.filter((p) => p !== path)].slice(0, RECENT_LIMIT) }));

      return {
        home: "",
        tabs: [],
        activeId: "",
        selection: [],
        anchor: null,
        renaming: null,
        cut: null,
        showHidden: false,
        view: "list",
        sort: { key: "name", asc: true },
        previewOpen: true,
        terminalOpen: false,
        paletteOpen: false,
        sidebarWidth: 220,
        filter: "",
        pinned: [],
        recent: [],

        init(home) {
          set({ home });
          if (!get().tabs.length) {
            const tab = newTab(home);
            set({ tabs: [tab], activeId: tab.id });
          }
        },
        navigate(path, select) {
          const tab = active();
          if (!tab || tab.path === path) return;
          patchActive({ path, back: [...tab.back, tab.path], forward: [] });
          resetSelection(select);
          visit(path);
        },
        back() {
          const tab = active();
          const path = tab?.back.at(-1);
          if (!tab || path === undefined) return;
          patchActive({ path, back: tab.back.slice(0, -1), forward: [tab.path, ...tab.forward] });
          // Finder reselects the folder you came out of.
          resetSelection(tab.path.startsWith(path) ? tab.path : undefined);
        },
        forward() {
          const tab = active();
          const [path, ...rest] = tab?.forward ?? [];
          if (!tab || path === undefined) return;
          patchActive({ path, back: [...tab.back, tab.path], forward: rest });
          resetSelection();
        },
        newTab(path) {
          const tab = newTab(path ?? active()?.path ?? get().home);
          set((s) => ({ tabs: [...s.tabs, tab], activeId: tab.id }));
          resetSelection();
        },
        closeTab(id = get().activeId) {
          const { tabs } = get();
          if (tabs.length === 1) return;
          const i = tabs.findIndex((t) => t.id === id);
          const next = tabs.filter((t) => t.id !== id);
          set({ tabs: next, activeId: id === get().activeId ? next[Math.min(i, next.length - 1)]!.id : get().activeId });
          resetSelection();
        },
        selectTab(id) {
          if (id === get().activeId) return;
          set({ activeId: id });
          resetSelection();
        },
        cycleTab(delta) {
          const { tabs, activeId } = get();
          const i = tabs.findIndex((t) => t.id === activeId);
          get().selectTab(tabs[(i + delta + tabs.length) % tabs.length]!.id);
        },
        select(selection, anchor) {
          set({ selection, anchor: anchor === undefined ? (selection.at(-1) ?? null) : anchor, renaming: null });
        },
        set,
        toggle(key) {
          set((s) => ({ [key]: !s[key] }));
        },
        togglePin(path) {
          set((s) => ({ pinned: s.pinned.includes(path) ? s.pinned.filter((p) => p !== path) : [...s.pinned, path] }));
        },
      };
    },
    {
      name: "ponder",
      version: 1,
      partialize: ({ tabs, activeId, showHidden, view, sort, previewOpen, sidebarWidth, pinned, recent }) => ({
        tabs: tabs.map((t) => ({ ...t, back: [], forward: [] })),
        activeId,
        showHidden,
        view,
        sort,
        previewOpen,
        sidebarWidth,
        pinned,
        recent,
      }),
    },
  ),
);

export const useActiveTab = () => useStore((s) => s.tabs.find((t) => t.id === s.activeId));
