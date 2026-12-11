import { useEffect, useState } from "react";
import { api, isDir, type Entry, type Resolve } from "../lib/api";
import { formatDate, formatSize } from "../lib/format";
import { basename, join } from "../lib/path";
import { useStore } from "../lib/store";
import { useConflict, type Conflict } from "../lib/transfer";
import { FileIcon } from "./FileIcon";
import { Button, Sheet } from "./ui";

/** Dialogs raised by file operations. */
export function FileDialogs() {
  const conflict = useConflict();
  return <Sheet open={conflict !== null} onCancel={() => conflict?.answer(null)} label="Name conflict">{conflict && <ConflictBody key={conflict.source} c={conflict} />}</Sheet>;
}

function ConflictBody({ c }: { c: Conflict }) {
  const name = basename(c.source);
  const [all, setAll] = useState(false);
  const [items, setItems] = useState<[Entry | null, Entry | null]>([null, null]);
  useEffect(() => {
    void Promise.all([api.stat(join(c.dest, name)).catch(() => null), api.stat(c.source).catch(() => null)]).then(setItems);
  }, [c.dest, c.source, name]);
  const answer = (resolve: Resolve) => c.answer({ resolve, all });

  return (
    <div className="flex flex-col gap-4 p-5">
      <div>
        <h2 className="text-body font-semibold">“{name}” already exists in “{basename(c.dest)}”</h2>
        <p className="mt-1 text-xs text-muted">Replacing moves the existing item to the Trash. You can undo with ⌘Z.</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Side title="Existing" entry={items[0]} />
        <Side title="Incoming" entry={items[1]} />
      </div>
      {c.remaining > 1 && (
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} className="accent-accent" />
          Apply to all {c.remaining} conflicts
        </label>
      )}
      <div className="flex justify-end gap-2">
        <Button onClick={() => c.answer(null)} className="mr-auto">
          Cancel
        </Button>
        <Button onClick={() => answer("skip")}>Skip</Button>
        <Button onClick={() => answer("keep")}>Keep Both</Button>
        <Button primary autoFocus onClick={() => answer("replace")}>
          Replace
        </Button>
      </div>
    </div>
  );
}

function Side({ title, entry }: { title: string; entry: Entry | null }) {
  const units = useStore((s) => s.sizeUnits);
  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-xl border border-stroke bg-card px-3 py-2.5">
      {entry && <FileIcon entry={entry} size={28} />}
      <div className="min-w-0 text-caption leading-4">
        <div className="text-faint">{title}</div>
        <div className="truncate text-muted tabular-nums">{entry ? (isDir(entry) ? "Folder" : formatSize(entry.size, units)) : "…"}</div>
        <div className="truncate text-muted tabular-nums">{entry ? formatDate(entry.modified) : ""}</div>
      </div>
    </div>
  );
}
