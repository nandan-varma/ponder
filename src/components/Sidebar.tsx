import { closestCenter, DndContext, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import clsx from "clsx";
import { AppWindow, Eject, ChevronRight, Code2, Download, FileText, Folder, HardDrive, House, Monitor, Pin, Settings2, Trash2, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { popupMenu, type Item as MenuEntry } from "../lib/menu";
import { api, type Place, type Tag } from "../lib/api";
import { tagCss, tagLabels } from "../lib/tags";
import { PIN_ZONE } from "../lib/dropTarget";
import { basename } from "../lib/path";
import { trackMouse } from "../lib/pointer";
import { rankRecents, stableRecents } from "../lib/visits";
import { isSettings, resizedWidth, tagPath, sidebarCss, SIDEBAR_WIDTH, useActiveTab, useStore, type SectionId } from "../lib/store";
import { attempt, toast } from "../lib/toast";
import { quiet } from "../lib/log";
import { Splitter, useSortSensors } from "./ui";

const ICONS: Record<string, LucideIcon> = {
  home: House,
  desktop: Monitor,
  documents: FileText,
  downloads: Download,
  code: Code2,
  applications: AppWindow,
  drive: HardDrive,
  trash: Trash2,
};

/** Recent goes last so its changes never push other sections around. */
export const SECTIONS: Record<SectionId, string> = { pinned: "Pinned", places: "Places", volumes: "Volumes", recent: "Recent", tags: "Tags" };
const RECENT_SLOTS = 5;

interface Item {
  path: string;
  name: string;
  icon: LucideIcon | ((props: { size?: number; className?: string }) => React.ReactNode);
  ejectable?: boolean;
}

/** A Finder tag's color dot, sized like the glyphs beside it; colorless tags get a ring. */
const tagIcon = (color: number) =>
  function TagIcon({ size = 15, className }: { size?: number; className?: string }) {
    return (
      <span className={clsx("grid shrink-0 place-items-center", className)} style={{ width: size, height: size }}>
        <span
          className={clsx("size-3 rounded-full", !color && "border-[1.5px] border-current")}
          style={{ background: tagCss(color) ?? undefined }}
        />
      </span>
    );
  };

/** Finder's standard tags, in Finder's order, loaded once. */
function useTags(): { items: Item[]; ready: boolean } {
  const [tags, setTags] = useState<Tag[] | null>(null);
  useEffect(() => void tagLabels().then(setTags, quiet), []);
  const items = useMemo(
    () => (tags ?? []).map((t) => ({ path: tagPath(t.name), name: t.name, icon: tagIcon(t.color) })),
    [tags],
  );
  return { items, ready: tags !== null };
}

const toItem = (p: Place): Item => ({ path: p.path, name: p.name, icon: ICONS[p.icon] ?? Folder, ejectable: p.ejectable });
const PLACES_CHANGED = "ponder:places-changed";
const folderItem = (path: string, home: string): Item => ({
  path,
  name: path === home ? "Home" : basename(path),
  icon: Folder,
});

/** Places in the user's saved order; ones not yet ordered keep their natural order at the end. */
const ordered = (places: Place[], order: string[]) => {
  const rank = (p: Place) => (order.includes(p.path) ? order.indexOf(p.path) : order.length);
  return [...places].sort((a, b) => rank(a) - rank(b));
};

function usePlaces() {
  const [places, setPlaces] = useState<[Place[], Place[]]>([[], []]);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // Keeps the last good list if the backend call fails.
    const load = () =>
      void api.places().then(([p, v]) => {
        setPlaces([p, v]);
        setReady(true);
      }, quiet);
    load();
    // Volumes come and go; refresh when the window regains focus.
    window.addEventListener("focus", load);
    window.addEventListener(PLACES_CHANGED, load);
    return () => {
      window.removeEventListener("focus", load);
      window.removeEventListener(PLACES_CHANGED, load);
    };
  }, []);
  return [places[0], places[1], ready] as const;
}

/**
 * The Recent section, frozen for the session: frecency sorts it once, then folders visited
 * since append instead of the section reshuffling as you navigate.
 */
function useFrozenRecents(exclude: Set<string>) {
  const visits = useStore((s) => s.visits);
  const excludeKey = [...exclude].sort().join("\n");
  const ranked = useMemo(
    () => rankRecents(visits, new Set(excludeKey ? excludeKey.split("\n") : []), RECENT_SLOTS, Date.now()),
    [visits, excludeKey],
  );
  const [shown, setShown] = useState<string[]>(() => ranked);
  useEffect(() => setShown((prev) => stableRecents(prev, ranked, RECENT_SLOTS)), [ranked]);
  return shown;
}

/** Widths for the placeholder rows, so each section's shape is settled before its list lands. */
const PENDING_WIDTHS = ["54%", "42%", "63%"];

export function Sidebar({ dropTarget }: { dropTarget: string | null }) {
  const [rawPlaces, rawVolumes, placesReady] = usePlaces();
  const s = useStore(
    useShallow(({ sidebarWidth, pinned, home, hiddenPlaces, placeOrder, hiddenSections, set }) => ({
      sidebarWidth, pinned, home, hiddenPlaces, placeOrder, hiddenSections, set,
    })),
  );
  const current = useActiveTab()?.path;
  const settingsOpen = isSettings(current);

  const hidden = new Set(s.hiddenPlaces);
  const places = ordered(rawPlaces, s.placeOrder).filter((p) => !hidden.has(p.path));
  const volumes = rawVolumes.filter((p) => !hidden.has(p.path));
  const exclude = new Set([...s.pinned, ...rawPlaces.map((p) => p.path), ...rawVolumes.map((p) => p.path)]);
  const recents = useFrozenRecents(exclude);
  const { items: tags, ready: tagsReady } = useTags();
  const pinning = dropTarget === PIN_ZONE;
  // Sections whose list is still loading reserve their space rather than popping in one by one.
  const pending: Partial<Record<SectionId, number>> = {
    ...(placesReady ? {} : { places: 5, volumes: 2 }),
    ...(tagsReady ? {} : { tags: 3 }),
  };

  const items: Record<SectionId, Item[]> = {
    pinned: s.pinned.map((p) => folderItem(p, s.home)),
    places: places.map(toItem),
    volumes: volumes.map(toItem),
    recent: recents.map((p) => folderItem(p, s.home)),
    tags,
  };
  const reorder: Partial<Record<SectionId, (paths: string[]) => void>> = {
    pinned: (pinned) => s.set({ pinned }),
    places: (placeOrder) => {
      // Hidden places aren't in the dragged list; keep their previous relative order after it.
      const kept = s.placeOrder.filter((p) => s.hiddenPlaces.includes(p));
      const added = s.hiddenPlaces.filter((p) => !kept.includes(p));
      s.set({ placeOrder: [...placeOrder, ...kept, ...added] });
    },
  };

  return (
    <aside
      style={{ width: sidebarCss(s.sidebarWidth) }}
      className="relative flex shrink-0 flex-col"
    >
      <nav
        data-drop={PIN_ZONE}
        className={clsx(
          "mx-1 flex-1 overflow-y-auto rounded-xl px-1 pt-1 pb-3 transition-colors [scrollbar-gutter:stable]",
          pinning && "bg-accent-soft/40 ring-1 ring-accent/50",
        )}
      >
        {(Object.keys(SECTIONS) as SectionId[]).map((id) => {
          const placeholders = pending[id] ?? 0;
          return s.hiddenSections.includes(id) || (!items[id].length && !placeholders && !(id === "pinned" && pinning)) ? null : (
            <Section
              key={id}
              id={id}
              items={items[id]}
              placeholders={placeholders}
              current={current}
              dropTarget={dropTarget}
              onReorder={reorder[id]}
            />
          );
        })}
      </nav>
      <div className="glass-divider-top mx-2 mb-2 pt-2">
        <button type="button" onClick={() => useStore.getState().openSettings()}
          aria-current={settingsOpen ? "page" : undefined}
          className={clsx("flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-body", settingsOpen ? "glass-sidebar-active text-fg" : "border border-transparent text-muted hover:bg-hover hover:text-fg")}
        ><Settings2 size={16} />Settings</button>
      </div>
      <Resizer />
    </aside>
  );
}


async function itemMenu(section: SectionId, path: string) {
  const st = useStore.getState();
  if (section === "tags") return popupMenu([{ text: "Open in New Tab", action: () => st.newTab(path) }]);
  const pinned = st.pinned.includes(path);
  const items: MenuEntry[] = [
    { text: "Open in New Tab", action: () => st.newTab(path) },
    { text: "Reveal in Finder", action: () => void attempt(() => revealItemInDir(path)) },
    { item: "Separator" },
    { text: pinned ? "Unpin" : "Pin", action: () => st.togglePin(path) },
  ];
  if (section === "places" || section === "volumes") {
    items.push({ text: "Hide", action: () => st.set({ hiddenPlaces: [...st.hiddenPlaces, path] }) });
  }
  if (section === "recent") {
    items.push({
      text: "Remove from Recent",
      action: () => {
        const { [path]: _, ...visits } = useStore.getState().visits;
        st.set({ visits });
      },
    });
  }
  await popupMenu(items);
}

async function sectionMenu(id: SectionId) {
  const st = useStore.getState();
  const items: MenuEntry[] = [{ text: `Hide ${SECTIONS[id]}`, action: () => st.set({ hiddenSections: [...st.hiddenSections, id] }) }];
  if (st.hiddenPlaces.length && (id === "places" || id === "volumes")) {
    items.push({ text: "Show Hidden Places", action: () => st.set({ hiddenPlaces: [] }) });
  }
  await popupMenu(items);
}

function Section({
  id,
  items,
  placeholders = 0,
  current,
  dropTarget,
  onReorder,
}: {
  id: SectionId;
  items: Item[];
  /** Rows of reserved space shown until the section's list arrives. */
  placeholders?: number;
  current?: string;
  dropTarget: string | null;
  onReorder?: (paths: string[]) => void;
}) {
  const collapsed = useStore((s) => s.collapsedSections.includes(id));
  const sensors = useSortSensors();
  const paths = items.map((i) => i.path);

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!onReorder || !over || active.id === over.id) return;
    onReorder(arrayMove(paths, paths.indexOf(String(active.id)), paths.indexOf(String(over.id))));
  };
  const toggle = () => {
    const { collapsedSections: c, set } = useStore.getState();
    set({ collapsedSections: collapsed ? c.filter((x) => x !== id) : [...c, id] });
  };

  return (
    <section className="mb-4">
      <button
        aria-expanded={!collapsed}
        onClick={toggle}
        onContextMenu={(e) => {
          e.preventDefault();
          void sectionMenu(id);
        }}
        className="group flex h-6 w-full items-center gap-1 rounded-md px-2.5 text-caption font-medium text-faint hover:text-muted"
      >
        <span>{SECTIONS[id]}</span>
        <span className="ml-1 h-px flex-1 bg-stroke" />
        <ChevronRight size={11} className={clsx("opacity-0 transition-transform duration-150 group-hover:opacity-100", !collapsed && "rotate-90")} />
      </button>
      {!collapsed && (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={paths} strategy={verticalListSortingStrategy} disabled={!onReorder}>
            {/* The list fades in once it lands; the placeholders keep its space until then. */}
            <div key={items.length ? "rows" : `pending-${placeholders}`} className={items.length ? "[animation:fade_150ms_ease-out]" : undefined}>
              {items.map((item) => (
                <Row key={item.path} section={id} item={item} active={current === item.path} dropping={dropTarget === item.path} />
              ))}
              {!items.length &&
                Array.from({ length: placeholders }, (_, i) => (
                  <div key={i} aria-hidden className="flex h-[32px] items-center gap-2.5 rounded-lg px-2.5">
                    <span className="size-[15px] shrink-0 rounded bg-hover" />
                    <span className="h-2 rounded-full bg-hover" style={{ width: PENDING_WIDTHS[i % PENDING_WIDTHS.length] }} />
                  </div>
                ))}
              {id === "pinned" && dropTarget === PIN_ZONE && (
                <div className="flex h-[30px] items-center gap-2.5 rounded-lg border border-dashed border-accent/60 px-2.5 text-xs text-accent">
                  <Pin size={13} /> Drop to pin
                </div>
              )}
            </div>
          </SortableContext>
        </DndContext>
      )}
    </section>
  );
}

async function eject(path: string, name: string) {
  if ((await attempt(() => api.eject(path))) === undefined) return;
  toast(`Ejected “${name}”`);
  window.dispatchEvent(new Event(PLACES_CHANGED));
  // Tabs inside the volume would show an error; send them home.
  const { tabs, home, set } = useStore.getState();
  const inside = (p: string) => p === path || p.startsWith(path + "/");
  if (tabs.some((t) => inside(t.path))) set({ tabs: tabs.map((t) => (inside(t.path) ? { ...t, path: home, back: [], forward: [] } : t)) });
}

function Row({ section, item: { path, name, icon: Icon, ejectable }, active, dropping }: { section: SectionId; item: Item; active: boolean; dropping: boolean }) {
  // Pointer-only sorting: dnd-kit's role/aria attributes would claim keyboard support it lacks.
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: path });
  const { navigate, togglePin } = useStore.getState();
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      style={{ transform: transform ? `translate3d(0, ${transform.y}px, 0)` : undefined, transition }}
      data-drop={path}
      data-drop-spring={section === "tags" ? undefined : "1"}
      title={path}
      onContextMenu={(e) => {
        e.preventDefault();
        void itemMenu(section, path);
      }}
      className={clsx(
        "group flex h-[32px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-body transition-[background-color,box-shadow,color] duration-150",
        active ? "glass-sidebar-active text-fg" : "border border-transparent text-muted hover:bg-hover hover:text-fg",
        dropping && "bg-accent-soft text-fg ring-1 ring-accent/60",
        isDragging && "relative z-10 bg-raised shadow-raised",
      )}
    >
      <button onClick={() => navigate(path)} className="flex h-full min-w-0 flex-1 items-center gap-2.5 text-left">
        <Icon size={15} strokeWidth={1.75} className={clsx("shrink-0", active ? "text-accent" : "text-faint group-hover:text-muted")} />
        <span className="min-w-0 flex-1 truncate">{name}</span>
      </button>
      {ejectable && (
        <button
          type="button"
          // A press here is a click, never the start of a row drag.
          onPointerDown={(e) => e.stopPropagation()}
          aria-label={`Eject ${name}`}
          title="Eject"
          onClick={() => {
            void eject(path, name);
          }}
          className="grid size-5 place-items-center rounded-md text-faint group-hover:text-fg hover:text-fg"
        >
          <Eject size={11} />
        </button>
      )}
      {section === "pinned" && (
        <button
          type="button"
          // A press here is a click, never the start of a row drag.
          onPointerDown={(e) => e.stopPropagation()}
          aria-label={`Unpin ${name}`}
          title="Unpin"
          onClick={() => togglePin(path)}
          className="grid size-5 place-items-center rounded-md text-faint opacity-0 group-hover:opacity-100 hover:text-fg focus-visible:opacity-100"
        >
          <Pin size={11} className="fill-current" />
        </button>
      )}
    </div>
  );
}

function Resizer() {
  const set = useStore((s) => s.set);
  const width = useStore((s) => s.sidebarWidth);
  const clamp = (w: number) => Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, w));
  return (
    <Splitter
      label="Resize sidebar"
      value={width}
      {...SIDEBAR_WIDTH}
      onStep={(d) => set({ sidebarWidth: clamp(width + d) })}
      className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize"
      onMouseDown={(e) => {
        e.preventDefault();
        const [x0, stored, shown] = [e.clientX, useStore.getState().sidebarWidth, e.currentTarget.parentElement!.offsetWidth];
        trackMouse((ev) => set({ sidebarWidth: resizedWidth(stored, shown, ev.clientX - x0, SIDEBAR_WIDTH) }));
      }}
    />
  );
}
