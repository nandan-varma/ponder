import { dirname } from "./path";
import { isVirtual, tagName } from "./store";

/** Sidebar free space pins folders instead of transferring files. */
export const PIN_ZONE = "ponder:pin";

export interface DropTarget {
  path: string;
  tabId?: string;
}

/** Resolve the innermost folder, sidebar row, breadcrumb, or tab under the pointer. */
export function targetAt(x: number, y: number): DropTarget | null {
  const element = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]");
  const path = element?.dataset.drop;
  return path ? { path, tabId: element?.dataset.dropTab } : null;
}

/** Paths that would actually move into `target`: not itself, an ancestor, or already there. */
export const transferable = (paths: string[], target: string) =>
  paths.filter((path) => path !== target && !target.startsWith(path + "/") && dirname(path) !== target);

/** Tags take any items (they get tagged); other pseudo-paths such as Settings take none. */
export const accepts = (paths: string[], target: string) =>
  target === PIN_ZONE || tagName(target) !== undefined ? paths.length > 0 : !isVirtual(target) && transferable(paths, target).length > 0;
