import { useVirtualizer } from "@tanstack/react-virtual";
import clsx from "clsx";
import { ArrowDown, ArrowUp } from "lucide-react";
import { memo, useEffect, useRef } from "react";
import { isDir, type Entry, type GitStatus } from "../lib/api";
import { formatAge, formatDate, formatSize, type SortKey } from "../lib/format";
import { useListing } from "../lib/listing";
import { backgroundContextMenu, backgroundMouseDown, itemContextMenu, itemMouseDown } from "../lib/pointer";
import { useStore } from "../lib/store";
import { FileIcon } from "./FileIcon";
import { GitBadge } from "./GitBadge";
import { RenameInput } from "./RenameInput";

const ROW = 28;
const GRID = "grid-cols-[minmax(200px,1fr)_110px_84px]";

const COLUMNS: { key: SortKey; label: string; className?: string }[] = [
  { key: "name", label: "Name", className: "pl-9" },
  { key: "modified", label: "Modified" },
  { key: "size", label: "Size", className: "justify-end" },
];

export function ListView({ dropTarget }: { dropTarget: string | null }) {
  const entries = useListing((s) => s.entries);
  const git = useListing((s) => s.git);
  const selection = useStore((s) => s.selection);
  const renaming = useStore((s) => s.renaming);
  const cut = useStore((s) => s.cut);
  const scrollRef = useRef<HTMLDivElement>(null);

  const virtual = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW,
    overscan: 12,
    paddingStart: 4,
    paddingEnd: 12,
  });

  // Keep the cursor visible as the keyboard moves it.
  const cursor = selection.at(-1);
  useEffect(() => {
    const i = entries.findIndex((e) => e.path === cursor);
    if (i >= 0) virtual.scrollToIndex(i, { align: "auto" });
  }, [cursor, entries, virtual]);

  const selected = new Set(selection);
  const cutSet = new Set(cut);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header />
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto" onMouseDown={backgroundMouseDown} onContextMenu={backgroundContextMenu}>
        <div style={{ height: virtual.getTotalSize() }} className="relative" onMouseDown={backgroundMouseDown}>
          {virtual.getVirtualItems().map((v) => {
            const entry = entries[v.index]!;
            const isSel = selected.has(entry.path);
            return (
              <Row
                key={entry.path}
                entry={entry}
                top={v.start}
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

function Header() {
  const sort = useStore((s) => s.sort);
  const set = useStore((s) => s.set);
  return (
    <div className={clsx("grid h-8 shrink-0 items-center px-2 text-[11px] text-faint", GRID)}>
      {COLUMNS.map((c) => {
        const active = sort.key === c.key;
        const Arrow = sort.asc ? ArrowUp : ArrowDown;
        return (
          <button
            key={c.key}
            onClick={() => set({ sort: { key: c.key, asc: active ? !sort.asc : c.key === "name" } })}
            className={clsx("flex items-center gap-1 px-2 transition-colors hover:text-fg", c.className, active && "text-muted")}
          >
            {c.label}
            {active && <Arrow size={10} strokeWidth={2.5} />}
          </button>
        );
      })}
    </div>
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
}: {
  entry: Entry;
  top: number;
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
      data-drop={folder ? entry.path : undefined}
      onMouseDown={(e) => itemMouseDown(e, entry)}
      onContextMenu={(e) => itemContextMenu(e, entry)}
      style={{ transform: `translateY(${top}px)`, height: ROW }}
      className={clsx(
        "absolute inset-x-1.5 grid items-center rounded-lg px-0.5",
        GRID,
        selected ? "bg-accent-soft" : "hover:bg-hover",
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
        {git && !renaming && (
          <span className="ml-auto flex shrink-0 items-center pr-2">
            <GitBadge status={git} folder={folder} />
          </span>
        )}
      </div>
      <span title={formatDate(entry.modified)} className="truncate px-2 text-xs text-muted tabular-nums">
        {formatAge(entry.modified)}
      </span>
      <span className="truncate px-2 text-right text-xs text-muted tabular-nums">{folder ? "" : formatSize(entry.size)}</span>
    </div>
  );
});
