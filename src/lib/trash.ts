import { api, type Trashed } from "./api";
import { reload } from "./listing";
import { basename } from "./path";
import { useStore } from "./store";
import { attempt, toast } from "./toast";
import { record } from "./undo";

/** Keeps where trashed items came from so Put Back can return them, newest 500. */
function rememberOrigins(pairs: [inTrash: string, original: string][]) {
  const { trashOrigins, set } = useStore.getState();
  const origins = { ...trashOrigins };
  // A path trashed again goes to the newest end, so the cap drops the oldest origin instead.
  for (const [p] of pairs) if (p) delete origins[p];
  const merged = { ...origins, ...Object.fromEntries(pairs.filter(([t]) => t)) };
  set({ trashOrigins: Object.fromEntries(Object.entries(merged).slice(-500)) });
}

/**
 * Moves `paths` to the Trash through Finder's own move, journaled for undo and Put Back.
 * Shared by the keyboard command and by drops on the Trash, so both behave identically.
 */
export async function trashPaths(paths: string[]): Promise<Trashed | undefined> {
  if (!paths.length) return;
  const what = paths.length === 1 ? `“${basename(paths[0]!)}”` : `${paths.length} items`;
  const confirmed = !useStore.getState().confirmTrash || (await api.confirm(`Move ${what} to the Trash?`, "You can undo this with ⌘Z.", "Move to Trash"));
  if (!confirmed) return;
  const trashed = await attempt(() => api.trash(paths));
  if (!trashed) return;
  const n = trashed.items.length;
  const moved = n === 1 ? `“${basename(trashed.items[0]![0])}”` : `${n} items`;
  // Items that made it are remembered and journaled even when a later one failed.
  rememberOrigins(trashed.items.map(([original, inTrash]) => [inTrash, original]));
  record(`Trash of ${moved}`, { t: "trash", pairs: trashed.items });
  if (trashed.error) toast(trashed.error, "error");
  else toast(`Moved ${moved} to Trash`);
  // Tag views aren't watched, so refresh here before choosing the next cursor.
  await reload();
  return trashed;
}
