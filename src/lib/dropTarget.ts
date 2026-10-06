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

export function accepts(paths: string[], target: string) {
  if (target === PIN_ZONE) return paths.length > 0;
  return paths.some((path) => path !== target && !target.startsWith(path + "/") && dirname(path) !== target);
}

export function transferable(paths: string[], target: string) {
  return paths.filter((path) => path !== target && !target.startsWith(path + "/") && dirname(path) !== target);
}
