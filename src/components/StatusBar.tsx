import { isDir } from "../lib/api";
import { formatSize } from "../lib/format";
import { basename } from "../lib/path";
import { useListing } from "../lib/listing";
import { useStore } from "../lib/store";
import { cancelCopy, useCopyProgress } from "../lib/transfer";

export function StatusBar() {
  const entries = useListing((s) => s.entries);
  const selection = useStore((s) => s.selection);
  const cut = useStore((s) => s.cut);
  const showHidden = useStore((s) => s.showHidden);
  const copy = useCopyProgress();

  const picked = new Set(selection);
  const files = entries.filter((e) => picked.has(e.path) && !isDir(e));
  const bytes = files.reduce((n, e) => n + e.size, 0);

  return (
    <footer className="flex h-7 shrink-0 items-center gap-3 glass-divider-top px-3.5 text-caption text-faint tabular-nums">
      <span>
        {selection.length ? `${selection.length} of ${entries.length} selected` : `${entries.length} items`}
        {files.length > 0 && ` · ${formatSize(bytes)}`}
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
