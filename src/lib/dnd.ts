import { startDrag } from "@crabnebula/tauri-plugin-drag";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { api } from "./api";
import { reload, useListing } from "./listing";
import { useStore } from "./store";
import { attempt, toast } from "./toast";

/**
 * Drags are native sessions so files can land in any app. Drops (from us or
 * from other apps) arrive as Tauri drag-drop events; the target is the folder
 * row under the cursor, or the current folder.
 */
export async function beginDrag(paths: string[]) {
  const icon = await api.dragIcon(paths[0]!).catch(() => "");
  await startDrag({ item: paths, icon, mode: "copy" });
}

const folderAt = (x: number, y: number) =>
  document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]")?.dataset.drop ?? null;

export function listenForDrops(onHover: (target: string | null) => void) {
  return getCurrentWebview().onDragDropEvent(async ({ payload }) => {
    if (payload.type === "leave") return onHover(null);
    const { x, y } = payload.position;
    const target = folderAt(x / devicePixelRatio, y / devicePixelRatio);
    if (payload.type === "over" || payload.type === "enter") return onHover(target ?? useListing.getState().path);
    onHover(null);
    const dest = target ?? useListing.getState().path;
    const sources = payload.paths.filter((p) => p !== dest && !dest.startsWith(p + "/"));
    if (!sources.length) return;
    // Same folder? Nothing to do. Items from elsewhere on this Mac move; Finder's rule
    // (copy across volumes) is approximated by the backend's rename-then-copy fallback.
    const fromHere = sources.every((p) => p.slice(0, p.lastIndexOf("/")) === dest);
    if (fromHere) return;
    const created = await attempt(() => api.move(sources, dest));
    if (!created) return;
    toast(`Moved ${created.length} item${created.length === 1 ? "" : "s"}`);
    if (dest === useListing.getState().path) {
      await reload();
      useStore.getState().select(created);
    }
  });
}
