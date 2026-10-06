import { Menu, type MenuItemOptions, type PredefinedMenuItemOptions } from "@tauri-apps/api/menu";
import { command } from "./commands";
import { useStore } from "./store";

const ACCEL: Record<string, string> = { mod: "Cmd", alt: "Alt", shift: "Shift", ctrl: "Ctrl", up: "Up", down: "Down", backspace: "Backspace", space: "Space", enter: "Enter" };
const accelerator = (s?: string) => s?.split("+").map((p) => ACCEL[p] ?? p.toUpperCase()).join("+");

type Item = MenuItemOptions | PredefinedMenuItemOptions;
const sep: Item = { item: "Separator" };

function item(id: string, title?: string): Item {
  const c = command(id);
  return {
    id,
    text: title ?? c.title,
    accelerator: accelerator(c.shortcut),
    enabled: c.enabled?.() ?? true,
    action: () => void c.run(),
  };
}

/** Native context menu for the selection, or for the folder background when nothing is targeted. */
export async function showContextMenu(onItem: boolean) {
  const { cut } = useStore.getState();
  const items: Item[] = onItem
    ? [
        item("file.open"),
        item("file.quicklook"),
        sep,
        item("open.vscode"),
        item("open.cursor"),
        item("open.zed"),
        item("open.finder"),
        sep,
        item("file.rename"),
        item("file.duplicate"),
        item("file.trash"),
        sep,
        item("edit.copy"),
        item("edit.cut"),
        item("edit.copyPath"),
      ]
    : [
        item("file.newFolder"),
        item("file.newFile"),
        sep,
        item("edit.paste", cut ? "Move Items Here" : "Paste"),
        item("edit.copyPath", "Copy Folder Path"),
        sep,
        item("open.vscode"),
        item("open.terminal"),
        item("view.terminal", "Toggle Built-in Terminal"),
        sep,
        item("view.hidden"),
      ];
  const menu = await Menu.new({ items });
  await menu.popup();
}
