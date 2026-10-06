import {
  AppWindow, ArrowDown10, ArrowDownAZ, ArrowLeft, ArrowRight, ArrowUp, BoxSelect, CalendarClock, ChevronLeft, ChevronRight, ClipboardPaste,
  Code2, Copy, CopyPlus, Download, Eye, EyeOff, FileArchive, FileCode, FilePlus, FolderInput, FolderOpen, FolderPlus, FolderSearch, GitBranch,
  Globe, History, House, Info, LayoutGrid, Link, List, Minus, Monitor, PackageOpen, PanelRight, PanelTop, Pencil, Pin, Plus, RefreshCw,
  Redo2, RotateCcw, Scissors, Search, Settings, Share, Shapes, SquareArrowOutUpRight, SquareTerminal, Terminal, TextCursorInput, Trash,
  Trash2, Type, Undo2, X, type LucideIcon,
} from "lucide-react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { log } from "./log";

/** Glyphs for commands in the menu bar and context menus, matching the sidebar's lucide set. */
const ICONS: Record<string, LucideIcon> = {
  "go.back": ArrowLeft, "go.forward": ArrowRight, "go.up": ArrowUp, "go.home": House, "go.desktop": Monitor, "go.downloads": Download,
  "go.folder": FolderSearch, "go.search": Search, "go.repoRoot": GitBranch, "go.pin": Pin,
  "file.open": FolderOpen, "file.openInNewTab": SquareArrowOutUpRight, "file.quicklook": Eye, "file.newFolder": FolderPlus, "file.newFile": FilePlus,
  "file.rename": Pencil, "file.batchRename": TextCursorInput, "file.duplicate": CopyPlus, "file.compress": FileArchive, "file.extract": PackageOpen,
  "file.share": Share, "file.info": Info, "file.putBack": RotateCcw, "file.emptyTrash": Trash, "file.trash": Trash2,
  "edit.undo": Undo2, "edit.redo": Redo2, "edit.copy": Copy, "edit.cut": Scissors, "edit.paste": ClipboardPaste, "edit.moveHere": FolderInput,
  "edit.copyPath": Link, "edit.copyName": Type, "edit.selectAll": BoxSelect,
  "view.list": List, "view.grid": LayoutGrid, "view.hidden": EyeOff, "view.preview": PanelRight, "view.terminal": SquareTerminal,
  "view.sortName": ArrowDownAZ, "view.sortKind": Shapes, "view.sortModified": CalendarClock, "view.sortSize": ArrowDown10, "view.reload": RefreshCw,
  "git.stage": Plus, "git.unstage": Minus, "git.discard": RotateCcw, "git.copyRelPath": FileCode, "git.openRemote": Globe,
  "open.editor": Code2, "open.vscode": Code2, "open.cursor": Code2, "open.zed": Code2, "open.terminal": Terminal, "open.finder": AppWindow,
  "app.settings": Settings, "window.newTab": Plus, "window.closeTab": X, "window.reopenTab": History, "window.duplicateTab": PanelTop,
  "window.nextTab": ChevronRight, "window.prevTab": ChevronLeft,
};

/** muda draws menu icons 18pt tall; 2× for Retina. */
const PX = 36;

const dark = () => matchMedia("(prefers-color-scheme: dark)").matches;
const cache = new Map<LucideIcon, Map<string, Promise<Uint8Array | undefined>>>();

/** The glyph as PNG bytes in the menu's text color, or undefined if it has none or can't be drawn. */
export function glyph(icon: LucideIcon | undefined): Promise<Uint8Array | undefined> {
  if (!icon) return Promise.resolve(undefined);
  const color = dark() ? "rgb(255 255 255 / 0.85)" : "rgb(0 0 0 / 0.8)";
  const byColor = cache.get(icon) ?? new Map<string, Promise<Uint8Array | undefined>>();
  cache.set(icon, byColor);
  let png = byColor.get(color);
  if (!png) byColor.set(color, (png = rasterize(renderToStaticMarkup(createElement(icon, { size: PX, color, strokeWidth: 1.5 })))));
  return png;
}

export const commandIcon = (id: string): LucideIcon | undefined => ICONS[id];

/** Called when the system switches light/dark, so menus can redraw their glyphs. */
export const onSchemeChange = (fn: () => void) => {
  const mq = matchMedia("(prefers-color-scheme: dark)");
  mq.addEventListener("change", fn);
  return () => mq.removeEventListener("change", fn);
};

/**
 * A tag's color dot for menus, like Finder's: filled in the label color, a ring when
 * colorless, with a check when the selection has the tag.
 */
export function tagGlyph(color: number, on: boolean): Promise<Uint8Array | undefined> {
  const css = color ? getComputedStyle(document.documentElement).getPropertyValue(`--color-tag-${color}`).trim() : "";
  const ink = dark() ? "rgb(255 255 255 / 0.85)" : "rgb(0 0 0 / 0.8)";
  const key = `${css || ink}:${on}`;
  let png = dots.get(key);
  if (!png) {
    const fill = css || "none";
    const check = on ? `<path d="M11 18.5l4.5 4.5 9-10" fill="none" stroke="${css ? "white" : ink}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>` : "";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PX}" height="${PX}" viewBox="0 0 36 36"><circle cx="18" cy="18" r="${css ? 11 : 10}" fill="${fill}" stroke="${css ? "none" : ink}" stroke-width="2.5"/>${check}</svg>`;
    dots.set(key, (png = rasterize(svg)));
  }
  return png;
}
const dots = new Map<string, Promise<Uint8Array | undefined>>();

async function rasterize(svg: string): Promise<Uint8Array | undefined> {
  try {
    const img = new Image(PX, PX);
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await img.decode();
    const canvas = new OffscreenCanvas(PX, PX);
    canvas.getContext("2d")!.drawImage(img, 0, 0, PX, PX);
    return new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
  } catch (e) {
    log.warn("menu glyph", e);
  }
}
