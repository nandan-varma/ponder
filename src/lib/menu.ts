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
import type { LucideIcon } from "lucide-react";
import { openPath } from "@tauri-apps/plugin-opener";
import { api, iconUrl } from "./api";
import { describe, log } from "./log";
import { commandIcon, glyph, onSchemeChange, tagGlyph } from "./menuIcons";
import { tagLabels } from "./tags";
import { command, commands, run, runFromMenu, toggleTag, type Command } from "./commands";
import { blockedInSettings, isEditable, modalOpen } from "./keyboard";
import { useListing } from "./listing";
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

/** `glyph` is drawn into the item's icon when the menu is built. */
export type Item = (MenuItemOptions | CheckMenuItemOptions | PredefinedMenuItemOptions | SubmenuOptions | IconMenuItemOptions) & { glyph?: LucideIcon };
const sep: Item = { item: "Separator" };

/**
 * Context-menu item. No `id`: Tauri routes clicks by id, so reusing the menu
 * bar's ids would make the two menus overwrite each other's handlers.
 */
function item(id: string, title?: string): Item {
  const c = command(id);
  return {
    text: title ?? c.title,
    glyph: commandIcon(id),
    accelerator: accelerator(c.shortcut),
    enabled: c.enabled?.() ?? true,
    action: () => run(id),
  };
}

/** Native context menu for the selection, or for the folder background when nothing is targeted. */
export async function showContextMenu(onItem: boolean) {
  const { cut } = useStore.getState();
  const items: Item[] = onItem
    ? [
        item("file.open"),
        ...(command("file.openInNewTab").enabled!() ? [item("file.openInNewTab")] : []),
        item("file.quicklook"),
        sep,
        item("open.editor"),
        item("open.finder"),
        ...(await openWith()),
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
        ...(await tagItems()),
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
        ...(useListing.getState().path === `${useStore.getState().home}/.Trash` ? [sep, item("file.emptyTrash")] : []),
        ...gitItems(),
      ];
  await popupMenu(items);
}


/** Tags submenu: Finder's standard tags plus any others on the selection, checked when all selected items have them. */
async function tagItems(): Promise<Item[]> {
  const sel = new Set(useStore.getState().selection);
  const entries = useListing.getState().entries.filter((e) => sel.has(e.path));
  // Standard tags first, then others on the selection; each with its color dot, checked when every item has it.
  const tags = new Map([...(await tagLabels()), ...entries.flatMap((e) => e.tags ?? [])].map((t) => [t.name, t.color]));
  const items: Item[] = await Promise.all(
    [...tags].map(async ([name, color]) => {
      const on = entries.length > 0 && entries.every((e) => e.tags?.some((t) => t.name === name));
      const icon = await tagGlyph(color, on);
      return icon ? { text: name, icon, action: () => void toggleTag(name) } : { text: name, checked: on, action: () => void toggleTag(name) };
    }),
  );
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
    items.map(async ({ glyph: g, ...o }) => {
      // A glyph becomes the icon unless the item has its own (an app icon) or a checkmark.
      const icon = !("checked" in o) && !("icon" in o && o.icon) ? await glyph(g) : undefined;
      if (icon) Object.assign(o, { icon });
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

/** "Open With" submenu for the first selected item, default app first. */
async function openWith(): Promise<Item[]> {
  const path = useStore.getState().selection[0];
  const apps = path ? ((await attempt(() => api.openWithApps(path))) ?? []) : [];
  if (!apps.length) return [];
  const icons = await Promise.all(
    apps.map((a) =>
      fetch(iconUrl(a.path, 16))
        .then((r) => (r.ok ? r.arrayBuffer() : undefined))
        .catch(() => undefined),
    ),
  );
  const items: Item[] = apps.map((a, i) => ({
    text: i === 0 ? `${a.name} (default)` : a.name,
    ...(icons[i] && { icon: new Uint8Array(icons[i]) }),
    action: () => void attempt(() => openPath(path!, a.path)),
  }));
  if (items.length > 1) items.splice(1, 0, sep);
  return [{ text: "Open With", items }];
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
  const live: [Command, MenuItem | IconMenuItem][] = [];
  const barItem = async (c: Command, run = () => !blocked(c) && runFromMenu(c.id)) => {
    const options = { id: c.id, text: c.title, accelerator: menuAccelerator(c), action: run };
    const icon = await glyph(commandIcon(c.id));
    const m = icon ? await IconMenuItem.new({ ...options, icon }) : await MenuItem.new(options);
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
  const shown = new Map<MenuItem | IconMenuItem, boolean>();
  const refresh = () => {
    for (const [c, m] of live) {
      // Undo/Redo stay enabled in text fields, where they edit the text.
      const text = (c.id === "edit.undo" || c.id === "edit.redo") && isEditable(document.activeElement);
      const on = text || ((c.enabled?.() ?? true) && !blocked(c));
      if (shown.get(m) !== on) void m.setEnabled(on);
      shown.set(m, on);
    }
  };
  refresh();
  const unsubs = [useStore.subscribe(refresh), useListing.subscribe(refresh), useJournal.subscribe(refresh)];
  document.addEventListener("focusin", refresh);
  document.addEventListener("focusout", refresh);
  // Glyphs are drawn in the menu's text color; redraw them for the new appearance.
  const unscheme = onSchemeChange(() => {
    for (const [c, m] of live) if (m instanceof IconMenuItem) void glyph(commandIcon(c.id)).then((icon) => icon && m.setIcon(icon));
  });
  return () => {
    unscheme();
    unsubs.forEach((u) => u());
    document.removeEventListener("focusin", refresh);
    document.removeEventListener("focusout", refresh);
  };
}
