import { isDir } from "../lib/api";
import { formatSize } from "../lib/format";
import { useListing } from "../lib/listing";
import { useStore } from "../lib/store";

export function StatusBar() {
  const entries = useListing((s) => s.entries);
  const selection = useStore((s) => s.selection);
  const cut = useStore((s) => s.cut);
  const showHidden = useStore((s) => s.showHidden);

  const picked = new Set(selection);
  const files = entries.filter((e) => picked.has(e.path) && !isDir(e));
  const bytes = files.reduce((n, e) => n + e.size, 0);

  return (
    <footer className="flex h-7 shrink-0 items-center gap-3 border-t border-stroke px-3.5 text-[11px] text-faint tabular-nums">
      <span>
        {selection.length ? `${selection.length} of ${entries.length} selected` : `${entries.length} items`}
        {files.length > 0 && ` · ${formatSize(bytes)}`}
      </span>
      {cut && <span className="text-accent">{cut.length} cut · ⌘V to move · esc to cancel</span>}
      <div className="flex-1" />
      {showHidden && <span>hidden files shown</span>}
    </footer>
  );
}
