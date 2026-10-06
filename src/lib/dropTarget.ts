import { dirname } from "./path";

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

export const accepts = (paths: string[], target: string) =>
  target === PIN_ZONE ? paths.length > 0 : transferable(paths, target).length > 0;
