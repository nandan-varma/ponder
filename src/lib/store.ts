import { create } from "zustand";
import { createJSONStorage, persist, type PersistStorage } from "zustand/middleware";
import { clampWidth, COLUMNS, DEFAULT_COLUMNS, type ColumnId } from "./columns";
import type { SizeUnits, Sort, SortKey } from "./format";
import { basename, dirname } from "./path";
import { recordVisit, type Visits } from "./visits";

export interface Tab {
  id: string;
  path: string;
  back: string[];
  forward: string[];
}

export type View = "list" | "grid";
export type Appearance = "system" | "light" | "dark";
export type Density = "compact" | "comfortable";
export type DateFormat = "relative" | "absolute";

/** The Settings page is a tab at this pseudo-path, so tab switching and navigation leave it naturally. */
export const SETTINGS = "ponder://settings";
export const isSettings = (path?: string) => path === SETTINGS;
/** A Finder tag is a pseudo-folder listing everything Spotlight finds with it. */
const TAG = "ponder://tag/";
export const tagPath = (name: string) => TAG + encodeURIComponent(name);
export const tagName = (path?: string) => (path?.startsWith(TAG) ? decodeURIComponent(path.slice(TAG.length)) : undefined);
/** What a tab, the window title or a summary calls `path`: Settings, a tag's name, Home or the folder name. */
export const pathLabel = (path: string, home: string) =>
  isSettings(path) ? "Settings" : (tagName(path) ?? (path === home ? "Home" : basename(path)));

/**
 * Labels for the tab bar. Folders that share a name (two `src` folders) show their parent
 * so the tabs stay tellable apart; a clash that survives that gets a number.
 */
export function tabLabels(tabs: Tab[], home: string): Map<string, string> {
  const base = tabs.map((t) => ({ id: t.id, path: t.path, label: pathLabel(t.path, home) }));
  const labels = base.map((b) => b.label);
  const distinct = base.map((b) => ({
    ...b,
    label: labels.indexOf(b.label) !== labels.lastIndexOf(b.label) ? `${b.label} — ${basename(dirname(b.path))}` : b.label,
  }));
  const counts = new Map<string, number>();
  for (const d of distinct) counts.set(d.label, (counts.get(d.label) ?? 0) + 1);
  const seen = new Map<string, number>();
  return new Map(
    distinct.map((d) => {
      if (counts.get(d.label) === 1) return [d.id, d.label];
      const n = (seen.get(d.label) ?? 0) + 1;
      seen.set(d.label, n);
      return [d.id, `${d.label} (${n})`];
    }),
  );
}
/** Pseudo-paths have no folder on disk to create in, watch or remember. */
export const isVirtual = (path?: string) => !!path?.startsWith("ponder://");
export type SectionId = "pinned" | "places" | "tags" | "recent" | "volumes";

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
  onboardingComplete: boolean;
  /** The path bar is a text field (Go to Folder). */
  pathEditing: boolean;
  /** Where items Ponder trashed came from, by their path in the Trash, for Put Back. */
  trashOrigins: Record<string, string>;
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
  /** App name for Open in Terminal. */
  terminalApp: string;
  /** Hue of the accent color, 0–360. */
  accentHue: number;
  /** Hue and saturation (%) of the neutral surfaces: the theme's tone. */
  surfaceHue: number;
  surfaceSat: number;
  /** List date columns: "2h ago" or full dates. */
  dateFormat: DateFormat;
  /** Sizes as Finder shows them (1 KB = 1000 bytes) or binary units (1 KiB = 1024). */
  sizeUnits: SizeUnits;
  confirmTrash: boolean;
  /** Finder-style spring-loaded folders: hovering during a drag opens them. */
  springLoad: boolean;
  /** Where ⌘T opens. */
  newTabFolder: "current" | "home";
  /** Checks GitHub for a newer release when Ponder launches. */
  autoUpdate: boolean;
  gitBadges: boolean;
  /** Quick Look thumbnails for images in the icon view. */
  thumbnails: boolean;
  /** Search also greps file contents. */
  searchContents: boolean;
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
  /** Focuses the Settings tab, opening one if needed. */
  openSettings(): void;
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
export const FONT_SIZE = { min: 10, max: 18 };
/** Ranges centred on the defaults (blur 60, tint 1) so either way has room. */
export const BLUR = { min: 0, max: 120 };
export const TINT = { min: 0.5, max: 1.5 };
export const SURFACE_SAT = { min: 0, max: 30 };
/** List row height in px: density sets it at the default 13px text, and it grows with the text. */
export const rowHeight = (density: Density, fontSize: number) => Math.round((density === "compact" ? 24 : 28) * (fontSize / 13));
const SORT_KEYS: SortKey[] = ["name", "modified", "created", "size", "kind", "ext"];
const clamp = (v: unknown, { min, max }: { min: number; max: number }, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

/** User configuration, stored in `~/.ponder/settings.json` (see `settingsFile.ts`). */
export const SETTINGS_KEYS = [
  "appearance", "accentHue", "surfaceHue", "surfaceSat", "blur", "tint", "density", "fontSize", "defaultView", "showHidden", "foldersFirst",
  "sort", "columns", "dateFormat", "sizeUnits", "gitBadges", "thumbnails", "previewOpen", "confirmTrash", "springLoad",
  "newTabFolder", "searchContents", "autoUpdate", "editor", "terminalApp", "shell", "terminalFontSize", "hiddenSections", "hiddenPlaces", "pinned",
] as const satisfies readonly (keyof State)[];
/** Session state, kept in app storage. */
const SESSION_KEYS = [
  "tabs", "activeId", "sidebarWidth", "previewWidth", "recentSearches", "visits", "columnWidths",
  "collapsedSections", "placeOrder", "onboardingComplete", "trashOrigins",
] as const satisfies readonly (keyof State)[];
const PERSISTED = [...SETTINGS_KEYS, ...SESSION_KEYS];
type Persisted = Pick<State, (typeof PERSISTED)[number]>;
const SECTION_IDS: SectionId[] = ["pinned", "places", "tags", "recent", "volumes"];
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
    blur: clamp(out.blur, BLUR, d.blur),
    tint: clamp(out.tint, TINT, d.tint),
    surfaceHue: Math.round(clamp(out.surfaceHue, { min: 0, max: 360 }, d.surfaceHue)),
    surfaceSat: Math.round(clamp(out.surfaceSat, SURFACE_SAT, d.surfaceSat)),
    terminalFontSize: clamp(out.terminalFontSize, { min: 9, max: 20 }, d.terminalFontSize),
    accentHue: Math.round(clamp(out.accentHue, { min: 0, max: 360 }, d.accentHue)),
    dateFormat: oneOf(out.dateFormat, ["relative", "absolute"] as const, d.dateFormat),
    sizeUnits: oneOf(out.sizeUnits, ["decimal", "binary"] as const, d.sizeUnits),
    newTabFolder: oneOf(out.newTabFolder, ["current", "home"] as const, d.newTabFolder),
    appearance: oneOf(out.appearance, ["system", "light", "dark"] as const, d.appearance),
    defaultView: oneOf(out.defaultView, ["list", "grid"] as const, d.defaultView),
    density: oneOf(out.density, ["compact", "comfortable"] as const, d.density),
    fontSize: Math.round(clamp(out.fontSize, FONT_SIZE, d.fontSize) * 4) / 4,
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
const uid = () => crypto.randomUUID();
const newTab = (path: string): Tab => ({ id: uid(), path, back: [], forward: [] });

export const useStore = create<State & Actions>()(
  persist(
    (set, get) => {
      const active = () => get().tabs.find((t) => t.id === get().activeId);
      const patchActive = (patch: Partial<Tab>) =>
        set((s) => ({ tabs: s.tabs.map((t) => (t.id === s.activeId ? { ...t, ...patch } : t)) }));
      const resetSelection = (select?: string) =>
        set({ selection: select ? [select] : [], anchor: select ?? null, renaming: null, filter: "", pathEditing: false });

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
        onboardingComplete: false,
        closedTabs: [],
        trashOrigins: {},
        gridColumns: 1,
        pathEditing: false,
        appearance: "system",
        blur: 60,
        tint: 1,
        defaultView: "list",
        density: "comfortable",
        fontSize: 13,
        foldersFirst: true,
        editor: "Visual Studio Code",
        shell: "/bin/zsh",
        terminalFontSize: 12,
        terminalApp: "Terminal",
        accentHue: 211,
        surfaceHue: 240,
        surfaceSat: 4,
        dateFormat: "relative",
        sizeUnits: "decimal",
        confirmTrash: false,
        springLoad: true,
        newTabFolder: "current",
        autoUpdate: true,
        gitBadges: true,
        thumbnails: true,
        searchContents: true,
        hiddenSections: [],
        collapsedSections: ["tags"],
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
          if (!tab) return;
          if (tab.path === path) {
            // Already here (a search result in this folder): just move the cursor.
            if (select) get().select([select]);
            return;
          }
          patchActive({ path, back: [...tab.back, tab.path], forward: [] });
          resetSelection(select);
          if (!isVirtual(path)) get().visit(path);
        },
        back() {
          get().go(-1);
        },
        forward() {
          get().go(1);
        },
        newTab(path) {
          const here = active()?.path;
          const fallback = get().newTabFolder === "home" || isVirtual(here) ? get().home : here;
          const tab = newTab(path ?? fallback ?? get().home);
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
        openSettings() {
          const tab = get().tabs.find((t) => isSettings(t.path));
          if (tab) get().selectTab(tab.id);
          else get().newTab(SETTINGS);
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
      version: 4,
      // v4 added the Tags section, collapsed until opened.
      migrate: (persisted, version) => {
        const s = persisted as { collapsedSections?: string[] };
        return version < 4 ? { ...s, collapsedSections: [...(s.collapsedSections ?? []), "tags"] } : s;
      },
      merge: (persisted, current) => ({ ...current, ...sanitize(persisted, current) }),
      // Settings live in ~/.ponder; app storage keeps the session. Tab history stays out.
      partialize: (s) => ({ ...Object.fromEntries(SESSION_KEYS.map((k) => [k, s[k]])), tabs: persistedTabs(s.tabs) }) as Persisted,
    },
  ),
);

export const useActiveTab = () => useStore((s) => s.tabs.find((t) => t.id === s.activeId));
