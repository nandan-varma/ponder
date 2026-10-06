import { create } from "zustand";
import { createJSONStorage, persist, type PersistStorage } from "zustand/middleware";
import { clampWidth, COLUMNS, DEFAULT_COLUMNS, type ColumnId } from "./columns";
import type { Sort, SortKey } from "./format";
import { mergeLegacyFrecency, recordVisit, type Visits } from "./visits";

export interface Tab {
  id: string;
  path: string;
  back: string[];
  forward: string[];
}

export type View = "list" | "grid";
export type Appearance = "system" | "light" | "dark";
export type Density = "compact" | "comfortable";
export type SectionId = "pinned" | "places" | "recent" | "volumes";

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
  sidebarWidth: number;
  previewWidth: number;
  /** Committed search queries, newest first. */
  recentSearches: string[];
  /** Visible list-view columns after Name, in display order. */
  columns: ColumnId[];
  /** User-set list-view column widths in px. */
  columnWidths: Partial<Record<ColumnId, number>>;
  /** Search query: narrows the current folder's listing in place; cleared on navigation. */
  filter: string;
  pinned: string[];
  /** Visited folders and opened files: Recent and search ranking (see `visits.ts`). */
  visits: Visits;
  settingsOpen: boolean;
  onboardingComplete: boolean;
  /** The path bar is a text field (Go to Folder). */
  pathEditing: boolean;
  /** Recently closed tabs, newest last, for ⇧⌘T. Session only. */
  closedTabs: Tab[];
  /** Tiles per row in the grid view, so ↑/↓ move by a row. Session only. */
  gridColumns: number;

  // Settings
  appearance: Appearance;
  /** WindowServer blur radius behind the window. */
  blur: number;
  /** Multiplier on surface tint opacity. */
  tint: number;
  defaultView: View;
  density: Density;
  /** Base UI text size in px; everything sized in em/rem scales with it. */
  fontSize: number;
  foldersFirst: boolean;
  /** App name passed to `open -a`. */
  editor: string;
  shell: string;
  terminalFontSize: number;
  hiddenSections: SectionId[];
  collapsedSections: SectionId[];
  hiddenPlaces: string[];
  /** User order of Places by path; unknown places go last. */
  placeOrder: string[];
}

interface Actions {
  init(home: string): void;
  navigate(path: string, select?: string): void;
  back(): void;
  forward(): void;
  newTab(path?: string): void;
  closeTab(id?: string): void;
  /** Closes every tab but `id`, or only those after it. */
  closeOtherTabs(id: string, rightOnly?: boolean): void;
  reopenTab(): void;
  duplicateTab(id?: string): void;
  moveTab(id: string, to: number): void;
  /** Jumps `steps` entries through the active tab's history: negative is back. */
  go(steps: number): void;
  selectTab(id: string): void;
  cycleTab(delta: number): void;
  select(paths: string[], anchor?: string | null): void;
  set(patch: Partial<State>): void;
  toggle(key: "showHidden" | "previewOpen" | "terminalOpen"): void;
  togglePin(path: string): void;
  /** Records a visit; navigation records folders itself. */
  visit(path: string, file?: boolean): void;
}

/**
 * JSON localStorage whose writes coalesce: selection, filter keystrokes and
 * resize drags call `set` at input rate, and each write would serialize the
 * whole persisted state (visits included) synchronously.
 */
const shallowEqual = (a: unknown, b: unknown) =>
  a === b ||
  (!!a && !!b && typeof a === "object" && typeof b === "object" &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([k, v]) => (b as Record<string, unknown>)[k] === v));

export function coalescedStorage<S>(backing: () => Storage, delay = 250): PersistStorage<S> & { flush(): void } {
  const json = createJSONStorage<S>(backing)!;
  let pending: (() => unknown) | null = null;
  let last: unknown;
  const flush = () => {
    const write = pending;
    pending = null;
    write?.();
  };
  return {
    getItem: json.getItem,
    setItem: (name, value) => {
      // Most updates (selection, filter, drags) touch no persisted field; skip re-serializing then.
      if (shallowEqual(last, value.state)) return;
      last = value.state;
      if (!pending) setTimeout(flush, delay);
      pending = () => json.setItem(name, value);
    },
    removeItem: json.removeItem,
    flush,
  };
}

const storage = coalescedStorage<unknown>(() => localStorage);
window.addEventListener("pagehide", storage.flush);

/** The child of `dir` on the way to `p`, if `p` is inside `dir`. */
export const childToward = (dir: string, p: string) => {
  const prefix = dir === "/" ? "/" : dir + "/";
  if (!p.startsWith(prefix) || p === dir) return undefined;
  return prefix + p.slice(prefix.length).split("/")[0];
};
const MAX_CLOSED = 20;
/** Shared by the resize handles and Settings sliders. */
export const SIDEBAR_WIDTH = { min: 170, max: 400 };
export const PREVIEW_WIDTH = { min: 240, max: 720 };
/** The file list keeps at least this much room; panes give way when the window is narrow. */
const LIST_MIN = 280;
/**
 * The stored width after dragging a pane edge by `delta` px from `shown` (its rendered width,
 * which a narrow window may clamp below `stored`). Shrinking stores what's shown; growing never
 * lowers the stored preference, so a narrow window doesn't overwrite it.
 */
export function resizedWidth(stored: number, shown: number, delta: number, { min, max }: { min: number; max: number }) {
  const next = Math.round(Math.min(max, Math.max(min, shown + delta)));
  return delta < 0 ? next : Math.max(stored, next);
}
export const sidebarCss = (w: number) =>
  `clamp(${SIDEBAR_WIDTH.min}px, calc(100vw - ${LIST_MIN + PREVIEW_WIDTH.min}px), ${w}px)`;
export const previewCss = (w: number, sidebar: number) =>
  `clamp(${PREVIEW_WIDTH.min}px, calc(100vw - ${sidebarCss(sidebar)} - ${LIST_MIN}px), ${w}px)`;
/** Shared by sanitize and the Settings slider. */
export const FONT_SIZE = { min: 11, max: 16 };
/** List row height in px: density sets it at the default 13px text, and it grows with the text. */
export const rowHeight = (density: Density, fontSize: number) => Math.round((density === "compact" ? 24 : 28) * (fontSize / 13));
const SORT_KEYS: SortKey[] = ["name", "modified", "created", "size", "kind", "ext"];
const clamp = (v: unknown, { min, max }: { min: number; max: number }, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

const PERSISTED = [
  "tabs", "activeId", "showHidden", "sort", "previewOpen", "sidebarWidth", "previewWidth", "recentSearches", "pinned",
  "visits", "columns", "columnWidths", "appearance", "blur", "tint", "defaultView", "density", "fontSize", "foldersFirst", "editor", "shell",
  "terminalFontSize", "hiddenSections", "collapsedSections", "hiddenPlaces", "placeOrder", "onboardingComplete",
] as const satisfies readonly (keyof State)[];
type Persisted = Pick<State, (typeof PERSISTED)[number]>;
const SECTION_IDS: SectionId[] = ["pinned", "places", "recent", "volumes"];
const oneOf = <T,>(v: unknown, options: readonly T[], fallback: T) => (options.includes(v as T) ? (v as T) : fallback);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const isTab = (t: unknown): t is Tab =>
  !!t && typeof (t as Tab).id === "string" && typeof (t as Tab).path === "string";

/**
 * Keeps only known persisted fields whose values fit the current shape, so stale or
 * hand-edited storage degrades to defaults instead of crashing or replacing actions.
 */
export function sanitize(raw: unknown, d: State): Partial<State> {
  const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: Partial<Persisted> = {};
  for (const k of PERSISTED) {
    // Same JSON type as the default (array vs object included), else the default stands.
    if (k in p && p[k] !== null && typeof p[k] === typeof d[k] && Array.isArray(p[k]) === Array.isArray(d[k])) Object.assign(out, { [k]: p[k] });
  }
  const tabs = (out.tabs ?? []).filter(isTab).map((t) => ({ id: t.id, path: t.path, back: [], forward: [] }));
  const columns = (out.columns ?? d.columns).filter((c): c is ColumnId => c in COLUMNS);
  const widths = Object.entries(out.columnWidths ?? {}).flatMap(([k, v]) =>
    k in COLUMNS && typeof v === "number" && Number.isFinite(v) ? [[k, clampWidth(k as ColumnId, v)]] : [],
  );
  const sort = out.sort && SORT_KEYS.includes(out.sort.key) ? { key: out.sort.key, asc: !!out.sort.asc } : d.sort;
  const visits = Object.fromEntries(
    Object.entries(out.visits ?? {}).filter(
      ([, v]) => !!v && Number.isFinite(v.count) && Number.isFinite(v.last),
    ),
  ) as Visits;
  return {
    ...out,
    visits,
    tabs,
    activeId: tabs.some((t) => t.id === out.activeId) ? out.activeId : (tabs[0]?.id ?? ""),
    columns: [...new Set(columns)],
    columnWidths: Object.fromEntries(widths),
    sort,
    sidebarWidth: clamp(out.sidebarWidth, SIDEBAR_WIDTH, d.sidebarWidth),
    previewWidth: clamp(out.previewWidth, PREVIEW_WIDTH, d.previewWidth),
    blur: clamp(out.blur, { min: 0, max: 60 }, d.blur),
    tint: clamp(out.tint, { min: 0.5, max: 1.15 }, d.tint),
    terminalFontSize: clamp(out.terminalFontSize, { min: 9, max: 20 }, d.terminalFontSize),
    appearance: oneOf(out.appearance, ["system", "light", "dark"] as const, d.appearance),
    defaultView: oneOf(out.defaultView, ["list", "grid"] as const, d.defaultView),
    density: oneOf(out.density, ["compact", "comfortable"] as const, d.density),
    fontSize: Math.round(clamp(out.fontSize, FONT_SIZE, d.fontSize)),
    recentSearches: strings(out.recentSearches ?? d.recentSearches),
    pinned: strings(out.pinned ?? d.pinned),
    hiddenPlaces: strings(out.hiddenPlaces ?? d.hiddenPlaces),
    placeOrder: strings(out.placeOrder ?? d.placeOrder),
    hiddenSections: strings(out.hiddenSections ?? d.hiddenSections).filter((x): x is SectionId => SECTION_IDS.includes(x as SectionId)),
    collapsedSections: strings(out.collapsedSections ?? d.collapsedSections).filter((x): x is SectionId => SECTION_IDS.includes(x as SectionId)),
  };
}
/** History isn't persisted; memoized so unchanged tabs keep their identity and skip a storage write. */
let tabsIn: Tab[] = [];
let tabsOut: Tab[] = [];
const persistedTabs = (tabs: Tab[]) => {
  if (tabs !== tabsIn) [tabsIn, tabsOut] = [tabs, tabs.map((t) => ({ ...t, back: [], forward: [] }))];
  return tabsOut;
};
/** Upgrades stored state from older versions; `sanitize` then fills fields added since. */
export function migrate(old: unknown, version: number, now = Date.now()) {
  let s = old as { recent?: string[]; visits?: Visits };
  if (version < 2) {
    const { recent = [], ...rest } = s;
    // Seed frecency from the old newest-first list.
    s = { ...rest, visits: Object.fromEntries(recent.map((p, i) => [p, { count: 1, last: now - i }])) };
  }
  if (version < 3) s = { ...s, visits: mergeLegacyFrecency(s.visits ?? {}) };
  return s;
}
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
        sidebarWidth: 220,
        previewWidth: 320,
        recentSearches: [],
        columns: DEFAULT_COLUMNS,
        columnWidths: {},
        filter: "",
        pinned: [],
        visits: {},
        settingsOpen: false,
        onboardingComplete: false,
        closedTabs: [],
        gridColumns: 1,
        pathEditing: false,
        appearance: "system",
        blur: 24,
        tint: 1,
        defaultView: "list",
        density: "comfortable",
        fontSize: 13,
        foldersFirst: true,
        editor: "Visual Studio Code",
        shell: "/bin/zsh",
        terminalFontSize: 12,
        hiddenSections: [],
        collapsedSections: [],
        hiddenPlaces: [],
        placeOrder: [],

        init(home) {
          set({ home, view: get().defaultView });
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
          get().visit(path);
        },
        back() {
          get().go(-1);
        },
        forward() {
          get().go(1);
        },
        newTab(path) {
          const tab = newTab(path ?? active()?.path ?? get().home);
          set((s) => ({ tabs: [...s.tabs, tab], activeId: tab.id }));
          resetSelection();
        },
        closeTab(id = get().activeId) {
          const { tabs, activeId } = get();
          if (tabs.length === 1) return;
          const i = tabs.findIndex((t) => t.id === id);
          if (i < 0) return;
          const next = tabs.filter((t) => t.id !== id);
          set((s) => ({
            tabs: next,
            activeId: id === s.activeId ? next[Math.min(i, next.length - 1)]!.id : s.activeId,
            closedTabs: [...s.closedTabs, tabs[i]!].slice(-MAX_CLOSED),
          }));
          if (id === activeId) resetSelection();
        },
        closeOtherTabs(id, rightOnly) {
          const { tabs } = get();
          const i = tabs.findIndex((t) => t.id === id);
          if (i < 0) return;
          const gone = tabs.filter((_, j) => j !== i && (!rightOnly || j > i));
          if (!gone.length) return;
          const switching = get().activeId !== id && gone.some((t) => t.id === get().activeId);
          set((s) => ({
            tabs: s.tabs.filter((t) => !gone.includes(t)),
            activeId: switching ? id : s.activeId,
            closedTabs: [...s.closedTabs, ...gone].slice(-MAX_CLOSED),
          }));
          if (switching) resetSelection();
        },
        reopenTab() {
          const tab = get().closedTabs.at(-1);
          if (!tab) return;
          set((s) => ({ tabs: [...s.tabs, tab], activeId: tab.id, closedTabs: s.closedTabs.slice(0, -1) }));
          resetSelection();
        },
        duplicateTab(id = get().activeId) {
          const { tabs } = get();
          const i = tabs.findIndex((t) => t.id === id);
          if (i < 0) return;
          const copy = { ...tabs[i]!, id: uid() };
          set({ tabs: tabs.toSpliced(i + 1, 0, copy), activeId: copy.id });
          resetSelection();
        },
        moveTab(id, to) {
          const { tabs } = get();
          const i = tabs.findIndex((t) => t.id === id);
          if (i < 0 || i === to) return;
          const next = tabs.toSpliced(i, 1);
          next.splice(Math.max(0, Math.min(to, next.length)), 0, tabs[i]!);
          set({ tabs: next });
        },
        go(steps) {
          const tab = active();
          if (!tab || !steps) return;
          // One timeline: back (oldest first), current, forward (nearest first).
          const line = [...tab.back, tab.path, ...tab.forward];
          const at = tab.back.length + steps;
          if (at < 0 || at >= line.length) return;
          patchActive({ path: line[at], back: line.slice(0, at), forward: line.slice(at + 1) });
          // Finder reselects the folder you came out of.
          resetSelection(steps < 0 ? childToward(line[at]!, tab.path) : undefined);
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
        visit(path, file) {
          set((s) => ({ visits: recordVisit(s.visits, path, Date.now(), file) }));
        },
        togglePin(path) {
          set((s) => ({ pinned: s.pinned.includes(path) ? s.pinned.filter((p) => p !== path) : [...s.pinned, path] }));
        },
      };
    },
    {
      name: "ponder",
      storage: storage as never,
      version: 3,
      migrate: (old, version) => migrate(old, version) as never,
      merge: (persisted, current) => ({ ...current, ...sanitize(persisted, current) }),
      partialize: ({ tabs, activeId, showHidden, sort, previewOpen, sidebarWidth, pinned, visits, ...s }) => ({
        tabs: persistedTabs(tabs),
        activeId,
        showHidden,
        sort,
        previewOpen,
        sidebarWidth,
        previewWidth: s.previewWidth,
        recentSearches: s.recentSearches,
        pinned,
        visits,
        columns: s.columns,
        columnWidths: s.columnWidths,
        appearance: s.appearance,
        blur: s.blur,
        tint: s.tint,
        defaultView: s.defaultView,
        density: s.density,
        fontSize: s.fontSize,
        foldersFirst: s.foldersFirst,
        editor: s.editor,
        shell: s.shell,
        terminalFontSize: s.terminalFontSize,
        hiddenSections: s.hiddenSections,
        collapsedSections: s.collapsedSections,
        hiddenPlaces: s.hiddenPlaces,
        placeOrder: s.placeOrder,
        onboardingComplete: s.onboardingComplete,
      }),
    },
  ),
);

export const useActiveTab = () => useStore((s) => s.tabs.find((t) => t.id === s.activeId));
