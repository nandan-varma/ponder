import { useVirtualizer } from "@tanstack/react-virtual";
import clsx from "clsx";
import { memo, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { isDir, type Entry, type GitStatus } from "../lib/api";
import { useListing } from "../lib/listing";
import { backgroundContextMenu, itemContextMenu, itemMouseDown } from "../lib/pointer";
import { useStore, type Density } from "../lib/store";
import { FileIcon } from "./FileIcon";
import { GitBadge } from "./GitBadge";
import { RenameInput } from "./RenameInput";

const PAD = 12;

type TileSize = { w: number; h: number; box: number; icon: number };

/** Tile geometry from Density, widened and heightened with the text size so two-line names still fit. */
function tileSize(density: Density, fontSize: number): TileSize {
  const scale = fontSize / 13;
  const [w, box, icon] = density === "compact" ? [92, 60, 48] : [108, 72, 56];
  // pt-2 + gap-1.5 + two lines of text-xs at leading 1.35.
  return { w: Math.round(w * Math.max(1, scale)), h: Math.round(box + 8 + 6 + 2 * 12 * scale * 1.35), box, icon };
}

export function GridView({ dropTarget }: { dropTarget: string | null }) {
  const entries = useListing((s) => s.entries);
  const git = useListing((s) => s.git);
  const selection = useStore((s) => s.selection);
  const renaming = useStore((s) => s.renaming);
  const cut = useStore((s) => s.cut);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(1);
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const marqueeActive = useRef(false);
  const density = useStore((s) => s.density);
  const fontSize = useStore((s) => s.fontSize);
  const tile = useMemo(() => tileSize(density, fontSize), [density, fontSize]);
  const { w: TILE_W, h: TILE_H } = tile;

  const onBackgroundMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("[data-path]")) return;
    e.preventDefault();
    const el = scrollRef.current;
    if (!el) return;
    const bounds = el.getBoundingClientRect();
    const origin = { x: e.clientX - bounds.left + el.scrollLeft, y: e.clientY - bounds.top + el.scrollTop };
    const original = e.metaKey || e.shiftKey ? useStore.getState().selection : [];
    marqueeActive.current = true;
    if (!original.length) useStore.getState().select([]);
    const move = (ev: globalThis.MouseEvent) => {
      const x = ev.clientX - bounds.left + el.scrollLeft;
      const y = ev.clientY - bounds.top + el.scrollTop;
      const box = { x: Math.min(origin.x, x), y: Math.min(origin.y, y), w: Math.abs(x - origin.x), h: Math.abs(y - origin.y) };
      setMarquee(box);
      const hits = entries.filter((_, i) => {
        const left = PAD + (i % columns) * TILE_W;
        const top = PAD + Math.floor(i / columns) * TILE_H;
        return box.x < left + TILE_W && box.x + box.w > left && box.y < top + TILE_H && box.y + box.h > top;
      }).map((entry) => entry.path);
      useStore.getState().select([...new Set([...original, ...hits])]);
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      setMarquee(null);
      marqueeActive.current = false;
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  useEffect(() => {
    const el = scrollRef.current!;
    const ro = new ResizeObserver(() => setColumns(Math.max(1, Math.floor((el.clientWidth - PAD * 2) / TILE_W))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [TILE_W]);
  useEffect(() => useStore.getState().set({ gridColumns: columns }), [columns]);

  const rows = Math.ceil(entries.length / columns);
  const virtual = useVirtualizer({
    count: rows,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => TILE_H,
    // Rows just off screen start their thumbnails early, so scrolling reveals them ready.
    overscan: 6,
    paddingStart: PAD,
    paddingEnd: PAD,
  });
  // Rows were measured at the old tile height.
  useEffect(() => virtual.measure(), [virtual, TILE_H]);

  const cursor = selection.at(-1);
  useEffect(() => {
    const i = entries.findIndex((e) => e.path === cursor);
    if (i < 0 || marqueeActive.current) return;
    // Keep focus with keyboard navigation, but leave search and rename inputs alone.
    const focusedTile = scrollRef.current?.contains(document.activeElement) &&
      document.activeElement?.getAttribute("role") === "gridcell";
    virtual.scrollToIndex(Math.floor(i / columns), { align: "auto" });
    if (!focusedTile || renaming) return;
    const frame = requestAnimationFrame(() => {
      const tile = Array.from(scrollRef.current?.querySelectorAll<HTMLElement>("[role=gridcell]") ?? [])
        .find((el) => el.dataset.path === cursor);
      tile?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [cursor, entries, columns, virtual, renaming]);

  // Memoized: the virtualizer re-renders this on every scroll frame.
  const selected = useMemo(() => new Set(selection), [selection]);
  const cutSet = useMemo(() => new Set(cut), [cut]);

  return (
    <div
      ref={scrollRef}
      role="grid"
      aria-label="Files"
      aria-rowcount={rows}
      aria-colcount={columns}
      className="min-h-0 flex-1 overflow-auto"
      onMouseDown={onBackgroundMouseDown}
      onContextMenu={backgroundContextMenu}
    >
      <div style={{ height: virtual.getTotalSize() }} className="relative">
        {marquee && <div className="pointer-events-none absolute z-10 border border-accent bg-accent-soft" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
        {virtual.getVirtualItems().map((v) => (
          <div
            key={v.key}
            role="row"
            aria-rowindex={v.index + 1}
            className="absolute flex"
            style={{ transform: `translateY(${v.start}px)`, left: PAD, height: TILE_H }}
          >
            {entries.slice(v.index * columns, v.index * columns + columns).map((entry, column) => (
              <Tile
                key={entry.path}
                entry={entry}
                size={tile}
                selected={selected.has(entry.path)}
                tabbable={entry.path === cursor || (!cursor && v.index === 0 && column === 0)}
                column={column + 1}
                renaming={renaming === entry.path}
                dimmed={cutSet.has(entry.path)}
                dropping={dropTarget === entry.path}
                git={git?.status[entry.name]}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

const Tile = memo(function Tile({
  entry,
  size,
  selected,
  tabbable,
  column,
  renaming,
  dimmed,
  dropping,
  git,
}: {
  entry: Entry;
  size: TileSize;
  selected: boolean;
  tabbable: boolean;
  column: number;
  renaming: boolean;
  dimmed: boolean;
  dropping: boolean;
  git?: GitStatus;
}) {
  const folder = isDir(entry);
  return (
    <div
      data-path={entry.path}
      role="gridcell"
      aria-label={entry.name}
      aria-selected={selected}
      aria-colindex={column}
      tabIndex={tabbable ? 0 : -1}
      onFocus={() => {
        if (!selected) useStore.getState().select([entry.path]);
      }}
      data-drop={folder ? entry.path : undefined}
      onMouseDown={(e) => itemMouseDown(e, entry)}
      onContextMenu={(e) => itemContextMenu(e, entry)}
      style={{ width: size.w }}
      className={clsx("group flex flex-col items-center gap-1.5 px-1 pt-2", dimmed && "opacity-45")}
    >
      <div
        style={{ width: size.box, height: size.box }}
        className={clsx(
          "relative grid place-items-center rounded-xl transition-colors duration-150",
          selected ? "glass-file-selected" : "border border-transparent group-hover:bg-hover",
          dropping && "bg-accent-soft ring-1 ring-accent",
        )}
      >
        <FileIcon entry={entry} size={size.icon} thumbnail />
        {git && (
          <span className="absolute top-1 right-1 grid min-w-4 place-items-center rounded-full bg-popover px-1 py-px shadow-sm">
            <GitBadge status={git} folder={false} />
          </span>
        )}
      </div>
      {renaming ? (
        <RenameInput path={entry.path} name={entry.name} className="w-full text-center text-xs" />
      ) : (
        <span
          data-name
          className={clsx(
            "line-clamp-2 max-w-full rounded-md px-1.5 py-px text-center text-xs leading-[1.35] break-words",
            selected ? "bg-accent-strong text-on-accent shadow-[0_2px_8px_-4px_rgb(0_0_0/0.45)]" : "text-fg/90",
            entry.hidden && !selected && "opacity-55",
          )}
        >
          {entry.name}
        </span>
      )}
    </div>
  );
});
