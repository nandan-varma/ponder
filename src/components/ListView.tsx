import { useVirtualizer } from "@tanstack/react-virtual";
import clsx from "clsx";
import { ArrowDown, ArrowUp } from "lucide-react";
import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, horizontalListSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { isDir, type Entry, type GitStatus } from "../lib/api";
import { clampWidth, COLUMN_IDS, COLUMNS, columnWidth, fitWidth, gridTemplate, toggleColumn, type ColumnId } from "../lib/columns";
import { formatAge, formatDate, formatSize, kindLabel, type SortKey } from "../lib/format";
import { useListing } from "../lib/listing";
import { popupMenu } from "../lib/menu";
import { extname } from "../lib/path";
import { backgroundContextMenu, backgroundMouseDown, itemContextMenu, itemMouseDown } from "../lib/pointer";
import { rowHeight, useStore } from "../lib/store";
import { FileIcon } from "./FileIcon";
import { GitBadge } from "./GitBadge";
import { RenameInput } from "./RenameInput";
import { Splitter } from "./ui";

export function ListView({ dropTarget }: { dropTarget: string | null }) {
  const entries = useListing((s) => s.entries);
  const git = useListing((s) => s.git);
  const selection = useStore((s) => s.selection);
  const renaming = useStore((s) => s.renaming);
  const cut = useStore((s) => s.cut);
  const cols = useStore((s) => s.columns);
  const widths = useStore((s) => s.columnWidths);
  const template = useMemo(() => gridTemplate(cols, widths), [cols, widths]);
  const row = useStore((s) => rowHeight(s.density, s.fontSize));
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);

  const virtual = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => row,
    overscan: 12,
    paddingStart: 4,
    paddingEnd: 12,
  });
  // Cached row offsets were measured at the old height.
  useEffect(() => virtual.measure(), [row, virtual]);

  // Keep the cursor visible as the keyboard moves it.
  const cursor = selection.at(-1);
  useEffect(() => {
    const i = entries.findIndex((e) => e.path === cursor);
    if (i < 0) return;
    // Keep focus with keyboard navigation, but leave search and rename inputs alone.
    const focusedRow = scrollRef.current?.contains(document.activeElement) &&
      document.activeElement?.getAttribute("role") === "option";
    virtual.scrollToIndex(i, { align: "auto" });
    if (!focusedRow || renaming) return;
    const frame = requestAnimationFrame(() => {
      const row = Array.from(scrollRef.current?.querySelectorAll<HTMLElement>("[role=option]") ?? [])
        .find((el) => el.dataset.path === cursor);
      row?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [cursor, entries, virtual, renaming]);

  // Memoized: the virtualizer re-renders this on every scroll frame.
  const selected = useMemo(() => new Set(selection), [selection]);
  const cutSet = useMemo(() => new Set(cut), [cut]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header cols={cols} template={template} scrolled={scrolled} />
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-auto"
        onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}
        onMouseDown={backgroundMouseDown}
        onContextMenu={backgroundContextMenu}
      >
        <div
          role="listbox"
          aria-label="Files"
          aria-multiselectable
          style={{ height: virtual.getTotalSize() }}
          className="relative"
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
                git={git?.status[entry.name]}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Plain-text cell value, shared by rendering and auto-fit. */
function cellText(id: ColumnId, e: Entry) {
  const folder = isDir(e);
  switch (id) {
    case "modified":
      return formatAge(e.modified);
    case "created":
      return formatAge(e.created);
    case "size":
      return folder ? "" : formatSize(e.size);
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
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    set({ columns: arrayMove(cols, cols.indexOf(active.id as ColumnId), cols.indexOf(over.id as ColumnId)) });
  };
  return (
    <div
      style={{ gridTemplateColumns: template }}
      onContextMenu={showColumnMenu}
      className={clsx(
        "grid h-8 shrink-0 items-center border-b px-2 text-caption text-faint transition-colors",
        scrolled ? "border-stroke shadow-[0_1px_0_var(--glass-edge)]" : "border-transparent",
      )}
    >
      <SortButton label="Name" sortKey="name" className="pl-9" />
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
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const col = COLUMNS[id];
  return (
    <div
      ref={setNodeRef}
      style={{ transform: transform ? `translateX(${transform.x}px)` : undefined, transition }}
      className={clsx("relative flex h-full min-w-0 items-center", isDragging && "z-10 opacity-70")}
      {...attributes}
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
      onClick={() => sortKey && set({ sort: { key: sortKey, asc: active ? !sort.asc : sortKey === "name" || sortKey === "kind" || sortKey === "ext" } })}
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
    const move = (m: PointerEvent) => {
      const { columnWidths, set } = useStore.getState();
      set({ columnWidths: { ...columnWidths, [id]: clampWidth(id, w0 + x0 - m.clientX) } });
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  const onDoubleClick = () => {
    const entries = useListing.getState().entries;
    const { columnWidths, set } = useStore.getState();
    set({ columnWidths: { ...columnWidths, [id]: fitWidth(id, entries.map((e) => cellText(id, e)), measurer()) } });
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
}: {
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
      data-drop={folder ? entry.path : undefined}
      onMouseDown={(e) => itemMouseDown(e, entry)}
      onContextMenu={(e) => itemContextMenu(e, entry)}
      style={{ transform: `translateY(${top}px)`, height: "var(--row-h)", gridTemplateColumns: template }}
      className={clsx(
        "absolute inset-x-1.5 grid items-center rounded-lg px-0.5",
        selected ? "glass-file-selected" : "border border-transparent hover:bg-hover",
        joinTop && "rounded-t-none",
        joinBottom && "rounded-b-none",
        cursor && "ring-1 ring-accent/50 ring-inset",
        dimmed && "opacity-45",
        dropping && "bg-accent-soft ring-1 ring-accent ring-inset",
      )}
    >
      <div className="flex min-w-0 items-center gap-2 pl-2">
        <FileIcon entry={entry} size={18} />
        {renaming ? (
          <RenameInput path={entry.path} name={entry.name} className="h-6 flex-1" />
        ) : (
          <span data-name className={clsx("truncate", entry.hidden && "opacity-55")}>
            {stem}
            {ext && <span className="text-faint">{ext}</span>}
          </span>
        )}
        {git && !renaming && !cols.includes("git") && (
          <span className="ml-auto flex shrink-0 items-center pr-2">
            <GitBadge status={git} folder={folder} />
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
            {cellText(id, entry)}
          </span>
        ),
      )}
    </div>
  );
});
