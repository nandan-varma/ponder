import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import clsx from "clsx";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { isApp, isDir, type Entry, type GitStatus } from "../lib/api";
import { useListing } from "../lib/listing";
import { rememberScroll, scrollKey, scrollMark } from "../lib/scrollMemory";
import { useDelayed } from "../lib/useDelayed";
import { backgroundContextMenu, itemContextMenu, itemMouseDown } from "../lib/pointer";
import { useStore, type Density } from "../lib/store";
import { FileIcon } from "./FileIcon";
import { GitBadge } from "./GitBadge";
import { TagDots } from "./TagDots";
import { RenameInput } from "./RenameInput";
import { useFollowCursor } from "./ui";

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
  const path = useListing((s) => s.path);
  const loading = useListing((s) => s.loading);
  const git = useListing((s) => s.git);
  const selection = useStore((s) => s.selection);
  const renaming = useStore((s) => s.renaming);
  const cut = useStore((s) => s.cut);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Start from the last known column count, so the grid doesn't flash one column per row.
  const [columns, setColumns] = useState(() => Math.max(1, useStore.getState().gridColumns));
  const skeleton = useDelayed(loading && entries.length === 0);
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const marqueeActive = useRef(false);
  const density = useStore((s) => s.density);
  const badges = useStore((s) => s.gitBadges);
  const thumbnails = useStore((s) => s.thumbnails);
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

  // Layout effect: the first paint already has the right column count.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const fit = () => setColumns(Math.max(1, Math.floor((el.clientWidth - PAD * 2) / TILE_W)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [TILE_W]);
  useEffect(() => useStore.getState().set({ gridColumns: columns }), [columns]);

  const rows = Math.ceil(entries.length / columns);
  const indexOf = useMemo(() => new Map(entries.map((e, i) => [e.path, i])), [entries]);
  const renamingRow = renaming ? Math.floor((indexOf.get(renaming) ?? -1) / columns) : -1;
  const virtual = useVirtualizer({
    count: rows,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => TILE_H,
    // Rows just off screen start their thumbnails early, so scrolling reveals them ready.
    overscan: 6,
    paddingStart: PAD,
    paddingEnd: PAD,
    // Keep the row with a rename in progress mounted: unmounting its field would cancel it.
    rangeExtractor: (range) => {
      const base = defaultRangeExtractor(range);
      return renamingRow < 0 || base.includes(renamingRow) ? base : [...base, renamingRow].sort((a, b) => a - b);
    },
  });
  // Rows were measured at the old tile height.
  useEffect(() => virtual.measure(), [virtual, TILE_H]);

  // Each folder remembers its scroll offset; one the user hasn't visited starts at the top.
  const scrollKeyFor = scrollKey("grid", path);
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
  // A marquee selects as it sweeps; it shouldn't scroll to each newly selected tile.
  const cursorRow = marqueeActive.current || cursorIndex < 0 ? -1 : Math.floor(cursorIndex / columns);
  useFollowCursor(scrollRef, cursor, cursorRow, () => virtual.scrollToIndex(cursorRow, { align: "auto" }), "gridcell", !!renaming);

  // Memoized: the virtualizer re-renders this on every scroll frame.
  const selected = useMemo(() => new Set(selection), [selection]);
  const cutSet = useMemo(() => new Set(cut), [cut]);

  return (
    <div
      ref={scrollRef}
      data-list
      tabIndex={-1}
      role="grid"
      aria-label="Files"
      aria-rowcount={rows}
      aria-colcount={columns}
      className="min-h-0 flex-1 overflow-auto outline-none [scrollbar-gutter:stable]"
      onScroll={(e) => {
        savedTop.current = e.currentTarget.scrollTop;
        rememberScroll(scrollKeyFor, { top: savedTop.current, cursor: selection.at(-1) });
      }}
      onMouseDown={onBackgroundMouseDown}
      onContextMenu={backgroundContextMenu}
    >
      {skeleton ? (
        <SkeletonTiles columns={columns} size={tile} />
      ) : (
      <div key={path} style={{ height: virtual.getTotalSize() }} className="relative [animation:fade_150ms_ease-out]">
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
                git={badges ? git?.status[entry.name] : undefined}
                thumbnail={thumbnails}
              />
            ))}
          </div>
        ))}
      </div>
      )}
    </div>
  );
}

/** Loading placeholder with the real tile geometry, so the grid doesn't jump when rows land. */
function SkeletonTiles({ columns, size }: { columns: number; size: TileSize }) {
  return (
    <div role="presentation" aria-hidden className="flex flex-wrap" style={{ padding: PAD }}>
      {Array.from({ length: Math.max(columns * 3, 9) }, (_, i) => (
        <div key={i} style={{ width: size.w, height: size.h }} className="flex flex-col items-center gap-1.5 px-1 pt-2">
          <span style={{ width: size.box, height: size.box }} className="rounded-xl bg-hover" />
          <span className="h-2 rounded-full bg-hover" style={{ width: "60%" }} />
        </div>
      ))}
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
  thumbnail,
}: {
  thumbnail: boolean;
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
      // An app bundle is a document, not a destination.
      data-drop={folder && !isApp(entry) ? entry.path : undefined}
      data-drop-spring={folder && !isApp(entry) ? "1" : undefined}
      onMouseDown={(e) => itemMouseDown(e, entry)}
      onContextMenu={(e) => itemContextMenu(e, entry)}
      style={{ width: size.w }}
      className={clsx("group flex flex-col items-center gap-1.5 px-1 pt-2", dimmed && "text-fg-dim")}
    >
      <div
        style={{ width: size.box, height: size.box }}
        className={clsx(
          "relative grid place-items-center rounded-xl transition-colors duration-150",
          selected ? "glass-file-selected" : "border border-transparent group-hover:bg-hover",
          dropping && "bg-accent-soft ring-1 ring-accent",
        )}
      >
        <FileIcon entry={entry} size={size.icon} thumbnail={thumbnail} />
        <span className="absolute bottom-1 left-1">
          <TagDots tags={entry.tags} />
        </span>
        {/* The slot is always there, so the tile doesn't shift when git status arrives. */}
        <span
          className={clsx(
            "absolute top-1 right-1 grid min-w-4 place-items-center rounded-full bg-popover px-1 py-px shadow-raised transition-opacity duration-150",
            git ? "opacity-100" : "opacity-0",
          )}
        >
          {git && <GitBadge status={git} folder={false} />}
        </span>
      </div>
      {renaming ? (
        <RenameInput path={entry.path} name={entry.name} className="w-full text-center text-xs" />
      ) : (
        <span
          data-name
          className={clsx(
            "line-clamp-2 max-w-full rounded-md px-1.5 py-px text-center text-xs leading-[1.35] break-words",
            selected
              ? "bg-accent-strong text-on-accent shadow-raised"
              : dimmed || entry.hidden
                ? "text-fg-dim"
                : "text-fg",
          )}
        >
          {entry.name}
        </span>
      )}
    </div>
  );
});
