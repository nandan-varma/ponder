import { basename, dirname } from "./path";
import { isVirtual, tagName } from "./store";

/** Sidebar free space pins folders instead of transferring files. */
export const PIN_ZONE = "ponder:pin";
/** The terminal accepts a drop as shell-quoted paths on its input line. */
export const TERMINAL_ZONE = "ponder:terminal";

export interface DropTarget {
  /** Folder, PIN_ZONE, TERMINAL_ZONE, or a tag pseudo-path. */
  path: string;
  tabId?: string;
  /** Opening this target after a hover helps (folders, tabs, sidebar places) — breadcrumbs don't. */
  spring?: boolean;
}

/** Applications are bundles: never a drop destination, never spring-loaded into. */
export const APP_BUNDLE = /\.app$/i;

/** A `.Trash` folder, on any volume. Dropping on one trashes, rather than moving into it. */
export const isTrashPath = (path: string) => /(^|\/)\.Trash(\/|$)/.test(path);

/** Case-insensitive path compare: the default APFS volume is case-insensitive. */
export const samePath = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const inside = (parent: string, child: string) =>
  parent === "/" ? child !== "/" : child.toLowerCase().startsWith(parent.toLowerCase() + "/");

/** Resolve the innermost folder, sidebar row, breadcrumb, terminal or tab under the pointer. */
export function targetAt(x: number, y: number): DropTarget | null {
  // A modal sheet owns the window: nothing behind it accepts a drop.
  if (document.querySelector("dialog[open]")) return null;
  // elementsFromPoint (not elementFromPoint): a toast or popover stacked above the list must not
  // hide the drop target beneath it.
  const elements = typeof document.elementsFromPoint === "function"
    ? document.elementsFromPoint(x, y)
    : [document.elementFromPoint(x, y)];
  for (const el of elements) {
    const host = el?.closest<HTMLElement>("[data-drop]");
    const path = host?.dataset.drop;
    if (!path || APP_BUNDLE.test(path)) continue;
    return { path, tabId: host.dataset.dropTab, spring: host.dataset.dropSpring === "1" };
  }
  return null;
}

/** Paths that would actually move into `target`: not itself, an ancestor, or already there. */
export const transferable = (paths: string[], target: string) =>
  paths.filter((path) => !samePath(path, target) && !inside(path, target) && !samePath(dirname(path), target));

export type DropKind = "transfer" | "trash" | "tag" | "pin" | "terminal" | "reject";

export interface Verdict {
  kind: DropKind;
  /** Paths the verdict applies to: the transferable ones, the folders to pin, the items to tag… */
  paths: string[];
  /** Transfer only: true moves, false copies. */
  move?: boolean;
  /** Tag only: the Finder tag name. */
  tag?: string;
}

export interface DragOptions {
  /** Paths known to be folders (from the listing, or a stat). */
  folders: ReadonlySet<string>;
  alt: boolean;
  meta: boolean;
  /** Whether a move between the sources and the target crosses volumes. */
  crossVolume: boolean;
}

/** Finder's rule: ⌥ copies, ⌘ moves; otherwise same volume moves and cross volume copies. */
export function operation({ alt, meta }: Pick<DragOptions, "alt" | "meta">, crossVolume: boolean): "move" | "copy" {
  if (alt) return "copy";
  if (meta) return "move";
  return crossVolume ? "copy" : "move";
}

/**
 * What dropping `paths` on `target` would do. Pure: callers pass the folders they know about,
 * the modifier keys and whether the move crosses volumes.
 */
export function verdict(paths: string[], target: string | null, opts: DragOptions): Verdict {
  if (!target) return { kind: "reject", paths: [] };
  if (target === PIN_ZONE) {
    const dirs = paths.filter((p) => opts.folders.has(p));
    return dirs.length ? { kind: "pin", paths: dirs } : { kind: "reject", paths: [] };
  }
  if (target === TERMINAL_ZONE) return paths.length ? { kind: "terminal", paths } : { kind: "reject", paths: [] };
  const tag = tagName(target);
  if (tag !== undefined) return paths.length ? { kind: "tag", tag, paths } : { kind: "reject", paths: [] };
  if (isTrashPath(target)) {
    // Items already in the Trash have nowhere to go.
    const sources = paths.filter((p) => !samePath(dirname(p), target));
    return sources.length ? { kind: "trash", paths: sources } : { kind: "reject", paths: [] };
  }
  if (isVirtual(target)) return { kind: "reject", paths: [] };
  // Dropping a selection onto one of its own members is a no-op, like Finder.
  if (paths.some((p) => samePath(p, target))) return { kind: "reject", paths: [] };
  const sources = transferable(paths, target);
  if (!sources.length) return { kind: "reject", paths: [] };
  return { kind: "transfer", paths: sources, move: operation(opts, opts.crossVolume) === "move" };
}

/** The action line of the drag ghost. `home` names the home folder "Home". */
export function actionLabel(v: Verdict, target: string | null, home = ""): { text: string; ok: boolean } {
  switch (v.kind) {
    case "pin":
      return { text: "Pin", ok: true };
    case "tag":
      return { text: `Tag “${v.tag}”`, ok: true };
    case "trash":
      return { text: "Move to Trash", ok: true };
    case "terminal":
      return { text: "Insert in Terminal", ok: true };
    case "transfer":
      return { text: `${v.move ? "Move" : "Copy"} to ${target === home ? "Home" : basename(target ?? "")}`, ok: true };
    case "reject":
      return { text: "Can’t drop here", ok: false };
  }
}
