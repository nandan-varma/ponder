import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import clsx from "clsx";
import { ArrowDown, ArrowUp } from "lucide-react";
import { closestCenter, DndContext, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, horizontalListSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isApp, isDir, type Entry, type GitStatus } from "../lib/api";
import { clampWidth, COLUMN_IDS, COLUMNS, columnWidth, fitWidth, NAME_MIN, toggleColumn, type ColumnId } from "../lib/columns";
import { defaultAsc, formatAge, formatDate, formatSize, kindLabel, type SizeUnits, type SortKey } from "../lib/format";
import { useListing } from "../lib/listing";
import { popupMenu } from "../lib/menu";
import { extname } from "../lib/path";
import { backgroundContextMenu, backgroundMouseDown, itemContextMenu, itemMouseDown } from "../lib/pointer";
import { rememberScroll, scrollKey, scrollMark } from "../lib/scrollMemory";
import { rowHeight, useStore } from "../lib/store";
import { useDelayed } from "../lib/useDelayed";
import { FileIcon } from "./FileIcon";
import { GitBadge } from "./GitBadge";
import { TagDots } from "./TagDots";
import { RenameInput } from "./RenameInput";
import { Splitter, useFollowCursor, useSortSensors } from "./ui";

/** Column widths as CSS variables, so a resize moves them without re-rendering every row. */
const templateWithVars = (cols: ColumnId[], widths: Partial<Record<ColumnId, number>>) =>
  [`minmax(${NAME_MIN}px,1fr)`, ...cols.map((c) => `var(--col-${c}, ${columnWidth(c, widths)}px)`)].join(" ");

export function ListView({ dropTarget }: { dropTarget: string | null }) {
  const entries = useListing((s) => s.entries);
  const path = useListing((s) => s.path);
  const loading = useListing((s) => s.loading);
  const git = useListing((s) => s.git);
  const selection = useStore((s) => s.selection);
  const renaming = useStore((s) => s.renaming);
  const cut = useStore((s) => s.cut);
  const cols = useStore((s) => s.columns);
  const widths = useStore((s) => s.columnWidths);
  const template = useMemo(() => templateWithVars(cols, widths), [cols, widths]);
  const row = useStore((s) => rowHeight(s.density, s.fontSize));
  const absolute = useStore((s) => s.dateFormat === "absolute");
  const sizeUnits = useStore((s) => s.sizeUnits);
  const badges = useStore((s) => s.gitBadges);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  // A fast folder never shows its skeleton; a slow one gets rows of the right shape.
  const skeleton = useDelayed(loading && entries.length === 0);

  const indexOf = useMemo(() => new Map(entries.map((e, i) => [e.path, i])), [entries]);
  const renamingIndex = renaming ? (indexOf.get(renaming) ?? -1) : -1;

  const virtual = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => row,
    overscan: 12,
    paddingStart: 4,
    paddingEnd: 12,
    // A row being renamed must stay mounted: unmounting its field would cancel the rename.
    rangeExtractor: (range) => {
      const base = defaultRangeExtractor(range);
      return renamingIndex < 0 || base.includes(renamingIndex) ? base : [...base, renamingIndex].sort((a, b) => a - b);
    },
  });
  // Cached row offsets were measured at the old height.
  useEffect(() => virtual.measure(), [row, virtual]);

  // Each folder remembers where it was left; a folder the user hasn't visited starts at the top.
  const scrollKeyFor = scrollKey("list", path);
  const savedTop = useRef(0);
  useEffect(() => {
    // Saved whenever the folder, the cursor or the listing changes; scrolling saves in its handler.
    if (entries.length) rememberScroll(scrollKeyFor, { top: savedTop.current, cursor: selection.at(-1) });
  }, [scrollKeyFor, selection, entries.length]);
  const restoredFor = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || restoredFor.current === path || !entries.length) return;
    savedTop.current = scrollMark(scrollKeyFor)?.top ?? 0;
    el.scrollTop = savedTop.current;
    restoredFor.current = path;
  }, [path, entries.length, scrollKeyFor]);

  const cursor = selection.at(-1);
  const cursorIndex = (cursor ? indexOf.get(cursor) : undefined) ?? -1;
  useFollowCursor(scrollRef, cursor, cursorIndex, () => virtual.scrollToIndex(cursorIndex, { align: "auto" }), "option", !!renaming);

  // Memoized: the virtualizer re-renders this on every scroll frame.
  const selected = useMemo(() => new Set(selection), [selection]);
  const cutSet = useMemo(() => new Set(cut), [cut]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header cols={cols} template={template} scrolled={scrolled} />
      <div
        ref={scrollRef}
        data-list
        tabIndex={-1}
        className="min-h-0 flex-1 overflow-auto outline-none [scrollbar-gutter:stable]"
        onScroll={(e) => {
          const el = e.currentTarget;
          savedTop.current = el.scrollTop;
          rememberScroll(scrollKeyFor, { top: el.scrollTop, cursor: selection.at(-1) });
          const next = el.scrollTop > 0;
          setScrolled((prev) => (prev === next ? prev : next));
        }}
        onMouseDown={backgroundMouseDown}
        onContextMenu={backgroundContextMenu}
      >
        {skeleton ? (
          <SkeletonRows cols={cols} template={template} />
        ) : (
        <div
          key={path}
          role="listbox"
          aria-label="Files"
          aria-multiselectable
          style={{ height: virtual.getTotalSize() }}
          className="relative [animation:fade_150ms_ease-out]"
          onMouseDown={backgroundMouseDown}
        >
          {virtual.getVirtualItems().map((v) => {
            const entry = entries[v.index]!;
            const isSel = selected.has(entry.path);
            return (
              <Row
                key={entry.path}
                entry={entry}
                index={v.index}
                count={entries.length}
                tabbable={entry.path === cursor || (!cursor && v.index === 0)}
                top={v.start}
                cols={cols}
                template={template}
                selected={isSel}
                cursor={cursor === entry.path && selected.size > 1}
                // Contiguous selections render as one rounded block.
                joinTop={isSel && selected.has(entries[v.index - 1]?.path ?? "")}
                joinBottom={isSel && selected.has(entries[v.index + 1]?.path ?? "")}
                renaming={renaming === entry.path}
                dimmed={cutSet.has(entry.path)}
                dropping={dropTarget === entry.path}
                git={badges ? git?.status[entry.name] : undefined}
                absolute={absolute}
                units={sizeUnits}
              />
            );
          })}
        </div>
        )}
      </div>
    </div>
  );
}

const SKELETON_WIDTHS = ["42%", "64%", "51%", "73%", "37%", "58%"];

/** Loading placeholder with the real row geometry: same height, same columns, icon and text bars. */
function SkeletonRows({ cols, template }: { cols: ColumnId[]; template: string }) {
  return (
    <div role="presentation" aria-hidden className="pt-1">
      {Array.from({ length: 14 }, (_, i) => (
        <div
          key={i}
          style={{ gridTemplateColumns: template, height: "var(--row-h)" }}
          className="mx-1.5 grid items-center rounded-lg px-0.5"
        >
          <div className="flex min-w-0 items-center gap-2 pl-2">
            <span className="size-[18px] shrink-0 rounded-md bg-hover" />
            <span className="h-2 rounded-full bg-hover" style={{ width: SKELETON_WIDTHS[i % SKELETON_WIDTHS.length] }} />
          </div>
          {cols.map((id) => (
            <span key={id} className="mx-2 h-2 rounded-full bg-hover" />
          ))}
        </div>
      ))}
    </div>
  );
}

/** Plain-text cell value, shared by rendering and auto-fit. */
function cellText(id: ColumnId, e: Entry, absolute: boolean, units: SizeUnits) {
  const date = absolute ? formatDate : formatAge;
  const folder = isDir(e);
  switch (id) {
    case "modified":
      return date(e.modified);
    case "created":
      return date(e.created);
    case "size":
      return folder ? "" : formatSize(e.size, units);
    case "kind":
      return kindLabel(e);
    case "ext":
      return folder ? "" : extname(e.name);
    case "git":
      return "";
  }
}

let canvas: CanvasRenderingContext2D | null = null;
/** Sets the cells' font (text-xs at the current text size) once per auto-fit, not per measured entry. */
function measurer() {
  canvas ??= document.createElement("canvas").getContext("2d")!;
  const scale = Number(getComputedStyle(document.documentElement).getPropertyValue("--ui-scale")) || 1;
  canvas.font = `${12 * scale}px ${getComputedStyle(document.body).fontFamily}`;
  const ctx = canvas;
  return (s: string) => ctx.measureText(s).width;
}

function showColumnMenu(e: React.MouseEvent) {
  e.preventDefault();
  e.stopPropagation();
  const { columns, sort, set } = useStore.getState();
  void popupMenu([
    ...COLUMN_IDS.map((id) => ({
      text: COLUMNS[id].label,
      checked: columns.includes(id),
      action: () => {
        const next = toggleColumn(useStore.getState().columns, id);
        // Hiding the sorted column falls back to Name.
        set(next.includes(id) || COLUMNS[id].sort !== sort.key ? { columns: next } : { columns: next, sort: { key: "name", asc: true } });
      },
    })),
    { item: "Separator" },
    { text: "Reset Column Widths", action: () => useStore.getState().set({ columnWidths: {} }) },
  ]);
}

function Header({ cols, template, scrolled }: { cols: ColumnId[]; template: string; scrolled: boolean }) {
  const set = useStore((s) => s.set);
  const sensors = useSortSensors();
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    set({ columns: arrayMove(cols, cols.indexOf(active.id as ColumnId), cols.indexOf(over.id as ColumnId)) });
  };
  return (
    <div
      style={{ gridTemplateColumns: template }}
      onContextMenu={showColumnMenu}
      className={clsx(
        // Same column edges as the rows: their 6px inset + 1px border + 2px padding, plus the 10px scrollbar gutter on the right.
        "grid h-8 shrink-0 items-center border-b pr-[19px] pl-[9px] text-caption text-faint transition-colors",
        scrolled ? "border-stroke" : "border-transparent",
      )}
    >
      {/* Lines up with the file name: the row's 8px padding, 18px icon and 8px gap. */}
      <SortButton label="Name" sortKey="name" className="pl-[34px]" />
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={cols} strategy={horizontalListSortingStrategy}>
          {cols.map((id) => (
            <HeaderCell key={id} id={id} />
          ))}
        </SortableContext>
      </DndContext>
    </div>
  );
}

function HeaderCell({ id }: { id: ColumnId }) {
  // Pointer-only sorting: spreading dnd-kit's role/tabIndex here would claim keyboard support.
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const col = COLUMNS[id];
  return (
    <div
      ref={setNodeRef}
      style={{ transform: transform ? `translateX(${transform.x}px)` : undefined, transition }}
      className={clsx("relative flex h-full min-w-0 items-center", isDragging && "z-10 opacity-70")}
      {...listeners}
    >
      <ResizeHandle id={id} />
      <SortButton label={col.label} sortKey={col.sort} className={clsx("flex-1", col.right && "justify-end")} />
    </div>
  );
}

function SortButton({ label, sortKey, className }: { label: string; sortKey?: SortKey; className?: string }) {
  const sort = useStore((s) => s.sort);
  const set = useStore((s) => s.set);
  const active = sortKey !== undefined && sort.key === sortKey;
  const Arrow = sort.asc ? ArrowUp : ArrowDown;
  return (
    <button
      disabled={!sortKey}
      // The header sits above a listbox, not in a table, so aria-sort has no valid host; the state goes in the name.
      aria-label={active ? `${label}, sorted ${sort.asc ? "ascending" : "descending"}` : sortKey ? `Sort by ${label}` : label}
      onClick={() => sortKey && set({ sort: { key: sortKey, asc: active ? !sort.asc : defaultAsc(sortKey) } })}
      className={clsx("flex min-w-0 items-center gap-1 px-2 transition-colors enabled:hover:text-fg", className, active && "text-muted")}
    >
      <span className="truncate">{label}</span>
      {active && <Arrow size={10} strokeWidth={2.5} className="shrink-0" />}
    </button>
  );
}

/** Drag the column's left edge to resize it; double-click to fit its contents. */
function ResizeHandle({ id }: { id: ColumnId }) {
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const w0 = columnWidth(id, useStore.getState().columnWidths);
    const root = document.documentElement;
    let latest = w0;
    let frame = 0;
    // The rows follow a CSS variable, so a drag costs one layout per frame and no re-renders.
    const apply = () => {
      frame = 0;
      root.style.setProperty(`--col-${id}`, `${latest}px`);
    };
    const move = (m: PointerEvent) => {
      latest = clampWidth(id, w0 + x0 - m.clientX);
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const finish = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", finish);
      el.removeEventListener("pointercancel", finish);
      const { columnWidths, set } = useStore.getState();
      set({ columnWidths: { ...columnWidths, [id]: latest } });
      // Drop the override once React has rendered the committed width, so nothing blinks.
      requestAnimationFrame(() => root.style.removeProperty(`--col-${id}`));
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", finish);
    el.addEventListener("pointercancel", finish);
  };
  const onDoubleClick = () => {
    const entries = useListing.getState().entries;
    const { columnWidths, set } = useStore.getState();
    const { dateFormat, sizeUnits } = useStore.getState();
    set({ columnWidths: { ...columnWidths, [id]: fitWidth(id, entries.map((e) => cellText(id, e, dateFormat === "absolute", sizeUnits)), measurer()) } });
  };
  const width = useStore((s) => columnWidth(id, s.columnWidths));
  return (
    <Splitter
      label={`Resize ${COLUMNS[id].label} column`}
      value={width}
      min={clampWidth(id, 0)}
      max={clampWidth(id, Infinity)}
      onStep={(d) => {
        const { columnWidths, set } = useStore.getState();
        set({ columnWidths: { ...columnWidths, [id]: clampWidth(id, width - d) } });
      }}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      onClick={(e) => e.stopPropagation()}
      className="group absolute inset-y-1 -left-1 z-10 flex w-2 cursor-col-resize justify-center"
    >
      <span className="w-px bg-stroke transition-colors group-hover:bg-faint" />
    </Splitter>
  );
}

/** Splits `name.ext` so the extension can be dimmed. Dotfiles keep their full name. */
function splitName(name: string, folder: boolean) {
  const dot = name.lastIndexOf(".");
  if (folder || dot <= 0) return [name, ""] as const;
  return [name.slice(0, dot), name.slice(dot)] as const;
}

const Row = memo(function Row({
  entry,
  top,
  selected,
  cursor,
  joinTop,
  joinBottom,
  renaming,
  dimmed,
  dropping,
  git,
  cols,
  template,
  index,
  count,
  tabbable,
  absolute,
  units,
}: {
  absolute: boolean;
  units: SizeUnits;
  entry: Entry;
  index: number;
  count: number;
  tabbable: boolean;
  top: number;
  cols: ColumnId[];
  template: string;
  selected: boolean;
  cursor: boolean;
  joinTop: boolean;
  joinBottom: boolean;
  renaming: boolean;
  dimmed: boolean;
  dropping: boolean;
  git?: GitStatus;
}) {
  const folder = isDir(entry);
  const [stem, ext] = splitName(entry.name, folder);
  return (
    <div
      data-path={entry.path}
      role="option"
      aria-label={entry.name}
      aria-selected={selected}
      aria-posinset={index + 1}
      aria-setsize={count}
      tabIndex={tabbable ? 0 : -1}
      onFocus={() => {
        if (!selected) useStore.getState().select([entry.path]);
      }}
      // An app bundle is a document, not a destination.
      data-drop={folder && !isApp(entry) ? entry.path : undefined}
      data-drop-spring={folder && !isApp(entry) ? "1" : undefined}
      onMouseDown={(e) => itemMouseDown(e, entry)}
      onContextMenu={(e) => itemContextMenu(e, entry)}
      style={{ transform: `translateY(${top}px)`, height: "var(--row-h)", gridTemplateColumns: template }}
      className={clsx(
        "absolute inset-x-1.5 grid items-center rounded-lg px-0.5",
        selected ? "glass-file-selected" : "border border-transparent hover:bg-hover",
        joinTop && "rounded-t-none",
        joinBottom && "rounded-b-none",
        cursor && "ring-1 ring-focus/50 ring-inset",
        dimmed && "text-fg-dim",
        dropping && "bg-accent-soft ring-1 ring-accent ring-inset",
      )}
    >
      <div className="flex min-w-0 items-center gap-2 pl-2">
        <FileIcon entry={entry} size={18} />
        {renaming ? (
          <RenameInput path={entry.path} name={entry.name} className="h-6 flex-1" />
        ) : (
          <span data-name className={clsx("truncate", entry.hidden && "text-fg-dim")}>
            {stem}
            {ext && <span className="text-faint">{ext}</span>}
          </span>
        )}
        {!renaming && <TagDots tags={entry.tags} />}
        {!renaming && !cols.includes("git") && (
          // Space for the badge is always reserved, so the name never re-truncates when git arrives.
          <span className="ml-auto flex w-5 shrink-0 items-center justify-end pr-1">
            <span className={clsx("grid w-2.5 place-items-center transition-opacity duration-150", git ? "opacity-100" : "opacity-0")}>
              {git && <GitBadge status={git} folder={folder} />}
            </span>
          </span>
        )}
      </div>
      {cols.map((id) =>
        id === "git" ? (
          <span key={id} className="flex justify-center">
            {git && <GitBadge status={git} folder={folder} />}
          </span>
        ) : (
          <span
            key={id}
            title={id === "modified" ? formatDate(entry.modified) : id === "created" ? formatDate(entry.created) : undefined}
            className={clsx("truncate px-2 text-xs text-muted tabular-nums", COLUMNS[id].right && "text-right")}
          >
            {cellText(id, entry, absolute, units)}
          </span>
        ),
      )}
    </div>
  );
});
