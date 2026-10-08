import { useMemo, useState } from "react";
import { api } from "../lib/api";
import { useBatchRename, planRenames } from "../lib/batchRename";
import { reload, useListing } from "../lib/listing";
import { basename } from "../lib/path";
import { useStore } from "../lib/store";
import { toast } from "../lib/toast";
import { record } from "../lib/undo";
import { Button, Sheet } from "./ui";

export function BatchRename() {
  const { items, close } = useBatchRename();
  return <Sheet open={items.length > 0} onCancel={close} label="Rename selected items" className="w-[520px]">
    {items.length > 0 && <Body key={items.map((i) => i.path).join("\n")} close={close} />}
  </Sheet>;
}

function Body({ close }: { close: () => void }) {
  const items = useBatchRename((s) => s.items);
  const all = useListing((s) => s.all);
  const folder = useListing((s) => s.path);
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [number, setNumber] = useState(false);
  const [start, setStart] = useState(1);
  const [busy, setBusy] = useState(false);
  const plans = useMemo(() => planRenames(items, all, find, replace, number, start), [items, all, find, replace, number, start]);
  const valid = plans.some((p) => !p.error) && plans.every((p) => !p.error || p.error === "Unchanged");

  async function apply() {
    if (!valid || busy) return;
    setBusy(true);
    const moved: [string, string][] = [];
    // The item being renamed when one fails; skipped (unchanged) items make `moved` no index for it.
    let current: string | undefined;
    try {
      // Check the folder again in case a new item appeared while this sheet was open.
      const fresh = await api.listDir(folder);
      const checked = planRenames(items, fresh, find, replace, number, start);
      if (checked.some((p) => p.error && p.error !== "Unchanged")) {
        toast("Names changed in this folder. Review the preview and try again.", "error");
        await reload(folder);
        return;
      }
      for (const plan of checked) {
        if (plan.error) continue;
        current = plan.oldName;
        const to = await api.rename(plan.from, plan.name);
        moved.push([plan.from, to]);
      }
      if (moved.length) {
        record(`Rename of ${moved.length} items`, { t: "move", pairs: moved });
        await reload(folder);
        if (useListing.getState().path === folder) useStore.getState().select(items.map((i) => moved.find(([from]) => from === i.path)?.[1] ?? i.path));
        toast(`Renamed ${moved.length} items`);
      }
      close();
    } catch (e) {
      // Keep successful renames undoable if a later item failed.
      if (moved.length) record(`Rename of ${moved.length} items`, { t: "move", pairs: moved });
      await reload(folder);
      toast(`Couldn’t rename ${current ?? basename(folder)}: ${String(e)}`, "error");
    } finally { setBusy(false); }
  }

  return <div className="flex flex-col gap-4 p-5">
    <div><h2 className="text-body font-semibold">Rename {items.length} items</h2><p className="mt-1 text-xs text-muted">Changes apply to names before file extensions.</p></div>
    <div className="grid grid-cols-2 gap-3 text-xs">
      <label className="flex flex-col gap-1 text-muted">Find<input autoFocus value={find} onChange={(e) => setFind(e.target.value)} className="rounded-lg border border-stroke bg-card px-2 py-1.5 text-fg" /></label>
      <label className="flex flex-col gap-1 text-muted">Replace with<input value={replace} onChange={(e) => setReplace(e.target.value)} className="rounded-lg border border-stroke bg-card px-2 py-1.5 text-fg" /></label>
    </div>
    <div className="flex items-center gap-3 text-xs text-muted">
      <label className="flex items-center gap-2"><input type="checkbox" checked={number} onChange={(e) => setNumber(e.target.checked)} className="accent-accent" />Add number</label>
      {number && <label className="flex items-center gap-2">Start at <input type="number" min={0} max={999999} value={start} onChange={(e) => setStart(Number(e.target.value))} className="w-20 rounded-lg border border-stroke bg-card px-2 py-1 text-fg" /></label>}
    </div>
    <div className="max-h-56 overflow-auto rounded-xl border border-stroke text-xs">
      {plans.map((p) => <div key={p.from} className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-stroke px-3 py-2 last:border-0">
        <span className="truncate text-muted" title={p.oldName}>{p.oldName}</span><span className="text-faint">→</span><span className={p.error && p.error !== "Unchanged" ? "truncate text-danger" : "truncate"} title={p.error ?? p.name}>{p.name}{p.error && p.error !== "Unchanged" ? ` (${p.error})` : ""}</span>
      </div>)}
    </div>
    <div className="flex justify-end gap-2"><Button onClick={close} disabled={busy}>Cancel</Button><Button primary disabled={!valid || busy} onClick={() => void apply()}>{busy ? "Renaming…" : "Rename"}</Button></div>
  </div>;
}
