import { useMemo } from "react";
import { isDir } from "../lib/api";
import { formatSize } from "../lib/format";
import { basename } from "../lib/path";
import { useListing } from "../lib/listing";
import { useStore } from "../lib/store";
import { cancelCopy, useCopyProgress } from "../lib/transfer";

export function StatusBar() {
  const entries = useListing((s) => s.entries);
  const loading = useListing((s) => s.loading);
  const selection = useStore((s) => s.selection);
  const cut = useStore((s) => s.cut);
  const showHidden = useStore((s) => s.showHidden);
  const sizeUnits = useStore((s) => s.sizeUnits);
  const copy = useCopyProgress();

  // Summing is cheap but this bar re-renders with every copy tick; only redo it when the sums change.
  const { files, bytes } = useMemo(() => {
    const picked = new Set(selection);
    let files = 0;
    let bytes = 0;
    for (const e of entries) {
      if (!picked.has(e.path) || isDir(e)) continue;
      files++;
      bytes += e.size;
    }
    return { files, bytes };
  }, [entries, selection]);

  // An empty folder mid-load isn't empty yet: never claim "0 items" while a listing is coming.
  const count = loading && !entries.length ? "—" : `${entries.length} items`;

  return (
    <footer className="flex h-7 shrink-0 items-center gap-3 glass-divider-top px-3.5 text-caption text-faint tabular-nums">
      <span>
        {selection.length ? `${selection.length} of ${entries.length} selected` : count}
        {files > 0 && ` · ${formatSize(bytes, sizeUnits)}`}
      </span>
      {cut && <span className="text-accent">{cut.length} cut · ⌘V to move · esc to cancel</span>}
      {copy && (
        <div className="flex min-w-0 items-center gap-2" role="status">
          <span className="max-w-44 truncate">{copy.cancelling ? "Stopping copy…" : `Copying ${basename(copy.current) || "items"}`}</span>
          <progress className="w-24" value={copy.copied} max={Math.max(copy.total, 1)} aria-label="Copy progress" />
          <span>{copy.total ? `${Math.min(100, Math.round(copy.copied / copy.total * 100))}%` : "…"}</span>
          <button type="button" className="text-accent hover:underline" onClick={cancelCopy} disabled={copy.cancelling}>Cancel</button>
        </div>
      )}
      <div className="flex-1" />
      {showHidden && <span>hidden files shown</span>}
    </footer>
  );
}
