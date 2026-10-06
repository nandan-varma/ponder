import { useVirtualizer } from "@tanstack/react-virtual";
import clsx from "clsx";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { isDir, type Entry, type GitStatus } from "../lib/api";
import { layout } from "../lib/keyboard";
import { useListing } from "../lib/listing";
import { backgroundContextMenu, backgroundMouseDown, itemContextMenu, itemMouseDown } from "../lib/pointer";
import { useStore } from "../lib/store";
import { FileIcon } from "./FileIcon";
import { GitBadge } from "./GitBadge";
import { RenameInput } from "./RenameInput";

const TILE_W = 108;
const TILE_H = 112;
const PAD = 12;

export function GridView({ dropTarget }: { dropTarget: string | null }) {
  const entries = useListing((s) => s.entries);
  const git = useListing((s) => s.git);
  const selection = useStore((s) => s.selection);
  const renaming = useStore((s) => s.renaming);
  const cut = useStore((s) => s.cut);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(1);

  useEffect(() => {
    const el = scrollRef.current!;
    const ro = new ResizeObserver(() => setColumns(Math.max(1, Math.floor((el.clientWidth - PAD * 2) / TILE_W))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  layout.columns = columns;

  const rows = Math.ceil(entries.length / columns);
  const virtual = useVirtualizer({
    count: rows,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => TILE_H,
    overscan: 3,
    paddingStart: PAD,
    paddingEnd: PAD,
  });

  const cursor = selection.at(-1);
  useEffect(() => {
    const i = entries.findIndex((e) => e.path === cursor);
    if (i >= 0) virtual.scrollToIndex(Math.floor(i / columns), { align: "auto" });
  }, [cursor, entries, columns, virtual]);

  // Memoized: the virtualizer re-renders this on every scroll frame.
  const selected = useMemo(() => new Set(selection), [selection]);
  const cutSet = useMemo(() => new Set(cut), [cut]);

  return (
    <div
      ref={scrollRef}
      className="min-h-0 flex-1 overflow-auto"
      onMouseDown={backgroundMouseDown}
      onContextMenu={backgroundContextMenu}
    >
      <div style={{ height: virtual.getTotalSize() }} className="relative" onMouseDown={backgroundMouseDown}>
        {virtual.getVirtualItems().map((v) => (
          <div
            key={v.key}
            className="absolute flex"
            style={{ transform: `translateY(${v.start}px)`, left: PAD, height: TILE_H }}
            onMouseDown={backgroundMouseDown}
          >
            {entries.slice(v.index * columns, v.index * columns + columns).map((entry) => (
              <Tile
                key={entry.path}
                entry={entry}
                selected={selected.has(entry.path)}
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
  selected,
  renaming,
  dimmed,
  dropping,
  git,
}: {
  entry: Entry;
  selected: boolean;
  renaming: boolean;
  dimmed: boolean;
  dropping: boolean;
  git?: GitStatus;
}) {
  const folder = isDir(entry);
  return (
    <div
      data-path={entry.path}
      data-drop={folder ? entry.path : undefined}
      onMouseDown={(e) => itemMouseDown(e, entry)}
      onContextMenu={(e) => itemContextMenu(e, entry)}
      style={{ width: TILE_W }}
      className={clsx("group flex flex-col items-center gap-1.5 px-1 pt-2", dimmed && "opacity-45")}
    >
      <div
        className={clsx(
          "relative grid size-[72px] place-items-center rounded-xl transition-colors duration-150",
          selected ? "bg-accent-soft" : "group-hover:bg-hover",
          dropping && "bg-accent-soft ring-1 ring-accent",
        )}
      >
        <FileIcon entry={entry} size={56} thumbnail />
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
            selected ? "bg-accent text-white" : "text-fg/90",
            entry.hidden && !selected && "opacity-55",
          )}
        >
          {entry.name}
        </span>
      )}
    </div>
  );
});
