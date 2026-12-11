import {
  CheckMenuItem,
  IconMenuItem,
  Menu,
  MenuItem,
  PredefinedMenuItem,
  Submenu,
  type CheckMenuItemOptions,
  type IconMenuItemOptions,
  type MenuItemOptions,
  type PredefinedMenuItemOptions,
  type SubmenuOptions,
} from "@tauri-apps/api/menu";
import { openPath } from "@tauri-apps/plugin-opener";
import { api, iconUrl, type App, type Tag } from "./api";
import { describe, ignore, log } from "./log";
import { tagGlyph, tagGlyphNow } from "./menuIcons";
import { tagLabels } from "./tags";
import { command, commands, run, runFromMenu, toggleTag, type Command } from "./commands";
import { blockedInSettings, isEditable, modalOpen } from "./keyboard";
import { useListing } from "./listing";
import { basename, extname, trashDir } from "./path";
import { useStore } from "./store";
import { attempt, toast } from "./toast";
import { useJournal } from "./undo";

const ACCEL: Record<string, string> = { mod: "Cmd", alt: "Alt", shift: "Shift", ctrl: "Ctrl", up: "Up", down: "Down", backspace: "Backspace", space: "Space", enter: "Enter" };
export const accelerator = (s?: string) => s?.split("+").map((p) => ACCEL[p] ?? p.toUpperCase()).join("+");

/**
 * Menu bar accelerator: the first shortcut with ⌘ or ⌃. Plain keys (space,
 * enter, /) stay with the keydown handler so they never steal typing.
 */
export const menuAccelerator = (c: Pick<Command, "shortcut" | "alt">) =>
  accelerator([c.shortcut, ...(c.alt ?? [])].find((k) => k && /(^|\+)(mod|ctrl)\+./.test(k)));

/** An item for the menu bar or a popup menu. Items carrying an `icon` are built as icon items. */
export type Item = MenuItemOptions | CheckMenuItemOptions | PredefinedMenuItemOptions | SubmenuOptions | IconMenuItemOptions;
const sep: Item = { item: "Separator" };

/**
 * Context-menu item. No `id`: Tauri routes clicks by id, so reusing the menu
 * bar's ids would make the two menus overwrite each other's handlers.
 */
function item(id: string, title?: string): Item {
  const c = command(id);
  return {
    text: title ?? c.title,
    accelerator: accelerator(c.shortcut),
    enabled: c.enabled?.() ?? true,
    action: () => run(id),
  };
}

/** Native context menu for the selection, or for the folder background when nothing is targeted. */
export async function showContextMenu(onItem: boolean) {
  const { cut } = useStore.getState();
  // Fill the caches in the background; the menu below only ever reads them.
  if (onItem) warmOpenWith(useStore.getState().selection[0]);
  warmTags();
  const items: Item[] = onItem
    ? [
        item("file.open"),
        ...(command("file.openInNewTab").enabled!() ? [item("file.openInNewTab")] : []),
        item("file.quicklook"),
        sep,
        item("open.editor"),
        item("open.finder"),
        ...openWith(),
        item("file.share"),
        sep,
        ...(command("file.putBack").enabled!() ? [item("file.putBack")] : []),
        item("file.info"),
        item("file.rename"),
        ...(command("file.batchRename").enabled!() ? [item("file.batchRename")] : []),
        item("file.duplicate"),
        item("file.compress"),
        ...(command("file.extract").enabled!() ? [item("file.extract")] : []),
        item("file.trash"),
        sep,
        item("edit.copy"),
        item("edit.cut"),
        item("edit.copyPath"),
        item("edit.copyName"),
        ...tagItems(),
        ...gitItems(),
      ]
    : [
        item("file.newFolder"),
        item("file.newFile"),
        sep,
        item("edit.paste", cut ? "Move Items Here" : "Paste"),
        item("edit.copyPath", "Copy Folder Path"),
        sep,
        item("open.editor"),
        item("open.terminal"),
        item("view.terminal", "Toggle Built-in Terminal"),
        sep,
        item("view.hidden"),
        ...(useListing.getState().path === trashDir(useStore.getState().home) ? [sep, item("file.emptyTrash")] : []),
        ...gitItems(),
      ];
  await popupMenu(items);
}


/** Finder's standard tags, cached for the session; a menu opened before they arrive omits them. */
let standardTags: Tag[] | undefined;

function warmTags() {
  if (standardTags) return;
  void tagLabels().then((tags) => {
    // tagLabels caches a failure as [] and retries on its own, so only a real answer is kept.
    if (tags.length) standardTags = tags;
  });
}

/** Tags submenu: the standard tags plus any others on the selection, checked when all items have them. */
function tagItems(): Item[] {
  const labels = standardTags;
  if (!labels) {
    warmTags();
    return [];
  }
  const sel = new Set(useStore.getState().selection);
  const entries = useListing.getState().entries.filter((e) => sel.has(e.path));
  const tags = new Map([...labels, ...entries.flatMap((e) => e.tags ?? [])].map((t) => [t.name, t.color]));
  const items: Item[] = [...tags].map(([name, color]) => {
    const on = entries.length > 0 && entries.every((e) => e.tags?.some((t) => t.name === name));
    // A dot that hasn't been drawn yet costs the icon, not the menu; the text stays.
    const icon = tagGlyphNow(color, on);
    return icon ? { text: name, icon, action: () => void toggleTag(name) } : { text: name, checked: on, action: () => void toggleTag(name) };
  });
  return items.length ? [sep, { text: "Tags", items }] : [];
}

/** Git submenu, only inside a repository. */
function gitItems(): Item[] {
  if (!useListing.getState().git) return [];
  const ids = ["git.stage", "git.unstage", "git.discard", "git.copyRelPath", "git.openRemote"];
  return [sep, { text: "Git", items: ids.filter((id) => command(id).enabled?.() !== false).map((id) => item(id)) }];
}

/** Shows a native context menu. Use this for every popup — see `materialize`. */
/** Never rejects: callers fire it from event handlers, so a failure is logged and shown here. */
export async function popupMenu(items: Item[]) {
  try {
    // Release the previous popup now rather than right after popup(): its click
    // is dispatched asynchronously and needs the items alive until then.
    const previous = popupResources.splice(0);
    await Promise.all(previous.map((r) => r.close()));
    const menu = await Menu.new({ items: await materialize(items) });
    popupResources.push(menu);
    await menu.popup();
  } catch (e) {
    log.error("context menu", e);
    toast(`Couldn’t open the menu: ${describe(e)}`, "error");
  }
}

type Resource = { close(): Promise<void> };
const popupResources: Resource[] = [];

/**
 * Turns item options into real menu-item resources. Options passed inline to
 * Menu.new get wrappers Tauri drops immediately, which unregisters their
 * click handlers — so inline context-menu items silently never fire.
 */
async function materialize(items: Item[]): Promise<(MenuItem | CheckMenuItem | Submenu | IconMenuItem | PredefinedMenuItem)[]> {
  return Promise.all(
    items.map(async (o) => {
      const r =
        "item" in o
          ? await PredefinedMenuItem.new(o)
          : "items" in o
            ? await Submenu.new({ ...o, items: await materialize(o.items as Item[]) })
            : "icon" in o && o.icon
              ? // A bad icon costs the icon, not the menu.
                await IconMenuItem.new(o as IconMenuItemOptions).catch((e: unknown) => {
                  log.warn(`menu icon for ${o.text}`, e);
                  const { icon: _, ...plain } = o as IconMenuItemOptions;
                  return MenuItem.new(plain);
                })
              : "checked" in o
                ? await CheckMenuItem.new(o as CheckMenuItemOptions)
                : await MenuItem.new(o as MenuItemOptions);
      popupResources.push(r);
      return r;
    }),
  );
}

/**
 * Open With needs an IPC for the apps and one request per icon, which used to delay the
 * whole menu. Both are cached per extension (a bundle is its own kind) and warmed when
 * the selection changes. A cold cache just leaves the submenu out; it appears next time.
 */
const appsByKind = new Map<string, App[]>();
const appIcons = new Map<string, Uint8Array>();
const iconLoads = new Set<string>();

/** Files of one kind share their apps; an app bundle is a kind of its own. */
const kindOf = (path: string) =>
  path.toLowerCase().endsWith(".app") ? path : extname(basename(path)).toLowerCase() || basename(path);

function loadAppIcon(appPath: string) {
  if (appIcons.has(appPath) || iconLoads.has(appPath)) return;
  iconLoads.add(appPath);
  void fetch(iconUrl(appPath, 16))
    .then(async (r) => {
      if (r.ok) appIcons.set(appPath, new Uint8Array(await r.arrayBuffer()));
    })
    // An app without a readable icon just shows as text; not worth a log line.
    .catch(() => {})
    .finally(() => iconLoads.delete(appPath));
}

/** Fetches, in the background, the apps that open `path` so the next Open With is instant. */
function warmOpenWith(path: string | undefined) {
  if (!path) return;
  const kind = kindOf(path);
  if (appsByKind.has(kind)) return;
  appsByKind.set(kind, []);
  void api.openWithApps(path).then(
    (apps) => {
      appsByKind.set(kind, apps);
      apps.forEach((a) => loadAppIcon(a.path));
    },
    // api.ts logged it; let the next open try again.
    () => appsByKind.delete(kind),
  );
}

/** "Open With" submenu for the first selected item, default app first, from the cache only. */
function openWith(): Item[] {
  const path = useStore.getState().selection[0];
  if (!path) return [];
  const kind = kindOf(path);
  if (!appsByKind.has(kind)) warmOpenWith(path);
  const apps = appsByKind.get(kind) ?? [];
  const items: Item[] = apps.map((a, i) => {
    const icon = appIcons.get(a.path);
    return {
      text: i === 0 ? `${a.name} (default)` : a.name,
      ...(icon && { icon }),
      action: () => void attempt(() => openPath(path, a.path)),
    };
  });
  if (items.length > 1) items.splice(1, 0, sep);
  return items.length ? [{ text: "Open With", items }] : [];
}

/** The Tags submenu's dots, rasterised once per session while idle so its first open is instant. */
async function prewarmTagGlyphs() {
  const labels = await tagLabels();
  if (!labels.length) return;
  standardTags = labels;
  const colors = new Set([0, 1, 2, 3, 4, 5, 6, 7, ...labels.map((t) => t.color)]);
  await Promise.all([...colors].flatMap((c) => [tagGlyph(c, false), tagGlyph(c, true)]));
}

/** Items placed by hand in the menu bar rather than by group. */
const NATIVE_EDIT = new Set(["edit.undo", "edit.redo", "edit.copy", "edit.cut", "edit.paste", "edit.selectAll"]);

/** Accelerators that are also text-editing keys (⌘⌫ deletes to line start, ⌘↑/↓ jump). */
const TEXT_KEYS = /\+(Backspace|Up|Down|Left|Right)$/;

/**
 * Menu bar items that must not act right now: everything but the app menu
 * while Settings is open, and text-editing accelerators while a field has focus.
 */
const blocked = (c: Command) =>
  (modalOpen() && c.group !== "App") ||
  blockedInSettings(c) ||
  (isEditable(document.activeElement) && TEXT_KEYS.test(menuAccelerator(c) ?? ""));

/** The macOS menu bar, generated from the command registry. */
export async function installMenuBar() {
  const live: [Command, MenuItem][] = [];
  const barItem = async (c: Command, run = () => !blocked(c) && runFromMenu(c.id)) => {
    const m = await MenuItem.new({ id: c.id, text: c.title, accelerator: menuAccelerator(c), action: run });
    live.push([c, m]);
    return m;
  };
  const group = (g: Command["group"]) =>
    Promise.all(commands.filter((c) => c.group === g && !NATIVE_EDIT.has(c.id)).map((c) => barItem(c)));

  // Select All acts on text when a field has focus, else on the files.
  const selectAll = await barItem(command("edit.selectAll"), () => {
    const el = document.activeElement;
    if (isEditable(el)) (el as HTMLInputElement).select?.();
    else runFromMenu("edit.selectAll");
  });

  // Undo/Redo edit text in a focused field, else undo file operations.
  const textOr = (id: string, native: "undo" | "redo") => () => {
    if (isEditable(document.activeElement)) document.execCommand(native);
    else if (!blocked(command(id))) runFromMenu(id);
  };
  const undo = await barItem(command("edit.undo"), textOr("edit.undo", "undo"));
  const redo = await barItem(command("edit.redo"), textOr("edit.redo", "redo"));

  const windowMenu = await Submenu.new({
    text: "Window",
    items: [{ item: "Minimize" }, { item: "Maximize" }, sep, ...(await group("Window")), sep, { item: "BringAllToFront" }],
  });
  const help = await Submenu.new({ text: "Help", items: [] });
  const menu = await Menu.new({
    items: [
      {
        text: "Ponder",
        items: [{ item: { About: null } }, sep, ...(await group("App")), sep, { item: "Services" }, sep, { item: "Hide" }, { item: "HideOthers" }, { item: "ShowAll" }, sep, { item: "Quit" }],
      },
      { text: "File", items: [...(await group("File")), sep, ...(await group("Open"))] },
      {
        text: "Edit",
        items: [undo, redo, sep, { item: "Cut" }, { item: "Copy" }, { item: "Paste" }, selectAll, sep, ...(await group("Edit"))],
      },
      { text: "View", items: [...(await group("View")), sep, { item: "Fullscreen" }] },
      { text: "Go", items: await group("Go") },
      { text: "Git", items: await group("Git") },
      windowMenu,
      help,
    ],
  });
  await menu.setAsAppMenu();
  await windowMenu.setAsWindowsMenuForNSApp();
  await help.setAsHelpMenuForNSApp();

  // Mirror enabled state (selection, current folder) into the menu bar.
  const shown = new Map<MenuItem, boolean>();
  /** Re-evaluates the items `only` accepts; without it, all of them. */
  const reconcile = (only?: (c: Command) => boolean) => {
    for (const [c, m] of live) {
      if (only && !only(c)) continue;
      // Undo/Redo stay enabled in text fields, where they edit the text.
      const text = (c.id === "edit.undo" || c.id === "edit.redo") && isEditable(document.activeElement);
      const on = text || ((c.enabled?.() ?? true) && !blocked(c));
      if (shown.get(m) !== on) void m.setEnabled(on);
      shown.set(m, on);
    }
  };
  // One pass per frame: a reload touches several stores in a row.
  let frame = 0;
  const refresh = () => {
    if (!frame) {
      frame = requestAnimationFrame(() => {
        frame = 0;
        reconcile();
      });
    }
  };
  /** Focus moving only changes the items tied to typing (⌘⌫, ⌘↑/↓, Undo/Redo). */
  const refreshText = () =>
    reconcile((c) => c.id === "edit.undo" || c.id === "edit.redo" || TEXT_KEYS.test(menuAccelerator(c) ?? ""));
  reconcile();
  const unsubStore = useStore.subscribe((s, prev) => {
    refresh();
    if (s.selection[0] !== prev.selection[0]) warmOpenWith(s.selection[0]);
  });
  const unsubs = [unsubStore, useListing.subscribe(refresh), useJournal.subscribe(refresh)];
  document.addEventListener("focusin", refreshText);
  document.addEventListener("focusout", refreshText);
  void prewarmTagGlyphs().catch(ignore("menu glyphs"));
  // The first context menu on whatever is already selected is warm too.
  warmOpenWith(useStore.getState().selection[0]);
  return () => {
    unsubs.forEach((u) => u());
    if (frame) cancelAnimationFrame(frame);
    document.removeEventListener("focusin", refreshText);
    document.removeEventListener("focusout", refreshText);
  };
}
