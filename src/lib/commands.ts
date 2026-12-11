import { downloadDir, desktopDir } from "@tauri-apps/api/path";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openPath, openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { api, isApp, isDir, type Entry } from "./api";
import { useBatchRename } from "./batchRename";
import { repoRelative } from "./git";
import { reload, useListing } from "./listing";
import { ARCHIVE, defaultAsc, type SortKey } from "./format";
import { basename, dirname, trashDir } from "./path";
import { isVirtual, useStore } from "./store";
import { attempt, toast } from "./toast";
import { transfer } from "./transfer";
import { canRedo, canUndo, record, step } from "./undo";
import { checkForUpdates } from "./update";

export interface Command {
  id: string;
  title: string;
  group: "App" | "Go" | "File" | "Edit" | "View" | "Git" | "Open" | "Window";
  shortcut?: string;
  /** Extra shortcuts that trigger the command but aren't displayed. */
  alt?: string[];
  /** Disabled commands are hidden from menus and ignore shortcuts. */
  enabled?: () => boolean;
  run: () => unknown;
}

const st = () => useStore.getState();
const cwd = () => useListing.getState().path;
/** A real folder is listed (not a tag), so items can be created or pasted into it. */
const inFolder = () => !isVirtual(cwd());
const selected = () => st().selection;
const hasSelection = () => selected().length > 0;
const selectedEntries = () => {
  const set = new Set(selected());
  return useListing.getState().entries.filter((e) => set.has(e.path));
};

/** Folders navigate; files open in their default app. */
export function open(entry: Pick<Entry, "path" | "targetKind" | "name">) {
  if (isDir(entry) && !isApp(entry)) return st().navigate(entry.path);
  st().visit(entry.path, true);
  return attempt(() => openPath(entry.path));
}

/**
 * Opens every selected file. One folder navigates; several open in new tabs
 * (navigating through each in turn would only leave a trail in Back).
 */
export function openSelection() {
  const entries = selectedEntries();
  const folders = entries.filter((e) => isDir(e) && !isApp(e));
  entries.filter((e) => !folders.includes(e)).forEach((e) => void open(e));
  if (folders.length === 1) st().navigate(folders[0]!.path);
  else folders.forEach((e) => st().newTab(e.path));
}

const openIn =(app: string) => () => attempt(() => openPath(selected()[0] ?? cwd(), app));

async function paste(move: boolean) {
  const sources = await api.pasteboardRead();
  if (!sources.length) return;
  const cut = st().cut;
  // A ⌘X'd set moves; anything else copied (including from Finder) copies.
  const shouldMove = move || (cut !== null && cut.length === sources.length && cut.every((p, i) => p === sources[i]));
  const dest = cwd();
  const done = await transfer(sources, dest, shouldMove);
  if (!done) return;
  if (shouldMove) {
    const remaining = sources.filter((p) => !done.sources.includes(p));
    st().set({ cut: (done.cancelled || done.error) && remaining.length ? remaining : null });
  }
  await reload();
  // Navigated away meanwhile: don't select paths that aren't listed.
  if (cwd() === dest) st().select(done.created);
}

async function create(kind: "dir" | "file") {
  const dest = cwd();
  const path = await attempt(() => (kind === "dir" ? api.createDir(dest) : api.createFile(dest)));
  if (!path) return;
  record(kind === "dir" ? "New Folder" : "New File", { t: "create", paths: [path] });
  await reload();
  if (cwd() !== dest) return;
  st().select([path]);
  st().set({ renaming: path });
}

export async function trashSelection() {
  const paths = selected();
  if (!paths.length) return;
  const what = paths.length === 1 ? `“${basename(paths[0]!)}”` : `${paths.length} items`;
  if (st().confirmTrash && !(await api.confirm(`Move ${what} to the Trash?`, "You can undo this with ⌘Z.", "Move to Trash"))) return;
  const last = useListing.getState().entries.findIndex((e) => e.path === paths.at(-1));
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
  const rest = useListing.getState().entries.filter((e) => !paths.includes(e.path));
  // Keep the cursor in place, like Finder.
  const next = rest[Math.min(last, rest.length - 1)];
  st().select(next ? [next.path] : []);
}

/** Keeps where trashed items came from so Put Back can return them, newest 500. */
function rememberOrigins(pairs: [inTrash: string, original: string][]) {
  const origins = { ...st().trashOrigins };
  // A path trashed again goes to the newest end, so the cap drops the oldest origin instead.
  for (const [p] of pairs) if (p) delete origins[p];
  const merged = { ...origins, ...Object.fromEntries(pairs.filter(([t]) => t)) };
  st().set({ trashOrigins: Object.fromEntries(Object.entries(merged).slice(-500)) });
}

const inTrash = () => cwd() === trashDir(st().home);
const returnable = () => selected().filter((p) => st().trashOrigins[p]);

async function putBack() {
  const pairs = returnable().map((p) => [p, st().trashOrigins[p]!] as [string, string]);
  if (!pairs.length) return;
  try {
    const done = await attempt(() => api.relocate(pairs));
    if (!done) return;
    const n = done.moved.length;
    const what = n === 1 ? `“${basename(done.moved[0]![1])}”` : `${n} items`;
    // A partial failure still put back the pairs before it: journal those so they can be undone.
    record(`Put Back of ${what}`, { t: "move", pairs: done.moved });
    if (done.error) toast(`Put back stopped: ${done.error}`, "error");
    else toast(n === 1 ? `Put back ${what}` : `Put back ${n} items`);
    const origins = { ...st().trashOrigins };
    for (const [p] of done.moved) delete origins[p];
    st().set({ trashOrigins: origins });
  } finally {
    // Reload even on failure: a partial Put Back must not leave the Trash listing stale.
    await reload();
  }
}

async function emptyTrash() {
  const ok = await api.confirm("Empty the Trash?", "Items in the Trash are deleted immediately. This can't be undone.", "Empty Trash");
  if (!ok || (await attempt(api.emptyTrash)) === undefined) return;
  st().set({ trashOrigins: {} });
  if (inTrash()) await reload();
}

/** Adds the tag to the selection, or removes it when every selected item already has it. */
export async function toggleTag(name: string) {
  const entries = selectedEntries();
  const on = !entries.every((e) => e.tags?.some((t) => t.name === name));
  if ((await attempt(() => api.setTag(entries.map((e) => e.path), name, on))) !== undefined) await reload();
}

/** Moves keyboard focus from the search field to the narrowed listing. */
export function selectFirst() {
  const first = useListing.getState().entries[0];
  st().select(first ? [first.path] : []);
}

const git = () => useListing.getState().git;
const changedSelection = () => selectedEntries().filter((e) => git()?.status[e.name]);
const hasChanges = () => changedSelection().length > 0;

async function gitAction(action: (paths: string[]) => Promise<void>) {
  const paths = changedSelection().map((e) => e.path);
  if ((await attempt(() => action(paths))) !== undefined) await reload();
}

async function discard() {
  const items = changedSelection();
  const what = items.length === 1 ? `“${items[0]!.name}”` : `${items.length} items`;
  const ok = await api.confirm(
    `Discard changes to ${what}?`,
    "Edits are restored to the last commit and can't be recovered. Untracked files are moved to the Trash.",
    "Discard Changes",
  );
  if (ok) await gitAction(api.gitDiscard);
}

/** Copies the selection (or the current folder), one line per item, mapped by `as`. */
async function copyTargets(as: (path: string) => string, noun: string) {
  const lines = (selected().length ? selected() : [cwd()]).map(as);
  await writeText(lines.join("\n"));
  toast(lines.length === 1 ? `Copied ${lines[0]}` : `Copied ${lines.length} ${noun}`);
}

/** Sorts by `key`; choosing the current key again flips the direction. */
const sortBy = (key: SortKey) => () => {
  const { sort, set } = st();
  set({ sort: { key, asc: sort.key === key ? !sort.asc : defaultAsc(key) } });
};

const goTo = (dir: () => Promise<string>) => async () => st().navigate(await dir());

export const commands: Command[] = [
  // Go
  { id: "go.back", title: "Back", group: "Go", shortcut: "mod+[", run: () => st().back() },
  { id: "go.forward", title: "Forward", group: "Go", shortcut: "mod+]", run: () => st().forward() },
  {
    id: "go.up",
    title: "Enclosing Folder",
    group: "Go",
    shortcut: "mod+up",
    enabled: () => inFolder() && cwd() !== "/",
    run: () => st().navigate(dirname(cwd()), cwd()),
  },
  { id: "go.home", title: "Home", group: "Go", shortcut: "mod+shift+h", run: () => st().navigate(st().home) },
  { id: "go.desktop", title: "Desktop", group: "Go", shortcut: "mod+shift+d", run: goTo(desktopDir) },
  { id: "go.downloads", title: "Downloads", group: "Go", shortcut: "alt+mod+l", run: goTo(downloadDir) },
  { id: "go.folder", title: "Go to Folder…", group: "Go", shortcut: "mod+shift+g", alt: ["mod+l"], run: () => st().set({ pathEditing: true }) },
  {
    id: "go.search",
    title: "Search",
    group: "Go",
    shortcut: "mod+f",
    alt: ["mod+p", "/"],
    run: () => document.querySelector<HTMLInputElement>("#search")?.focus(),
  },
  {
    id: "go.repoRoot",
    title: "Repository Root",
    group: "Go",
    shortcut: "mod+shift+r",
    enabled: () => git() !== null && git()!.root !== cwd(),
    run: () => st().navigate(git()!.root),
  },
  {
    id: "go.pin",
    title: "Pin / Unpin Folder",
    group: "Go",
    shortcut: "mod+shift+=",
    enabled: inFolder,
    run: () => st().togglePin(selectedEntries().find(isDir)?.path ?? cwd()),
  },

  // File
  {
    id: "file.open",
    title: "Open",
    group: "File",
    shortcut: "enter",
    alt: ["mod+down", "mod+o"],
    enabled: hasSelection,
    run: openSelection,
  },
  {
    id: "file.openInNewTab",
    title: "Open in New Tab",
    group: "File",
    shortcut: "alt+mod+o",
    enabled: () => selectedEntries().some(isDir),
    run: () => selectedEntries().filter(isDir).forEach((e) => st().newTab(e.path)),
  },
  {
    id: "file.quicklook",
    title: "Quick Look",
    group: "File",
    shortcut: "space",
    alt: ["mod+y"],
    enabled: hasSelection,
    run: () => quickLook("toggle"),
  },
  { id: "file.newFolder", title: "New Folder", group: "File", shortcut: "mod+shift+n", enabled: inFolder, run: () => create("dir") },
  { id: "file.newFile", title: "New File", group: "File", shortcut: "alt+mod+n", enabled: inFolder, run: () => create("file") },
  {
    id: "file.rename",
    title: "Rename",
    group: "File",
    shortcut: "f2",
    enabled: () => selected().length === 1,
    run: () => st().set({ renaming: selected()[0] }),
  },
  {
    id: "file.batchRename",
    title: "Rename Multiple…",
    group: "File",
    enabled: () => selectedEntries().length > 1,
    run: () => useBatchRename.getState().open(selectedEntries()),
  },
  {
    id: "file.duplicate",
    title: "Duplicate",
    group: "File",
    shortcut: "mod+d",
    enabled: () => inFolder() && hasSelection(),
    run: async () => {
      const dest = cwd();
      const done = await transfer(selected(), dest, false);
      if (!done) return;
      await reload();
      if (cwd() === dest) st().select(done.created);
    },
  },
  {
    id: "file.compress",
    title: "Compress to ZIP",
    group: "File",
    enabled: () => inFolder() && hasSelection(),
    run: async () => {
      const dest = cwd();
      const path = await attempt(() => api.compress(selected(), dest));
      if (!path) return;
      await reload();
      if (cwd() === dest) st().select([path]);
      toast(`Created “${basename(path)}”`);
    },
  },
  {
    id: "file.extract",
    title: "Extract Archive",
    group: "File",
    enabled: () => selectedEntries().length === 1 && ARCHIVE.test(selectedEntries()[0]!.name) && !isDir(selectedEntries()[0]!),
    run: async () => {
      const source = selected()[0];
      if (!source) return;
      const path = await attempt(() => api.extract(source));
      if (!path) return;
      await reload();
      if (cwd() === dirname(path)) st().select([path]);
      toast(`Extracted to “${basename(path)}”`);
    },
  },
  {
    id: "file.share",
    title: "Share…",
    group: "File",
    enabled: hasSelection,
    run: () => {
      // Anchor to the item on screen (Finder does), else the middle of the window.
      const paths = selected();
      const el = document.querySelector(`[data-path="${CSS.escape(paths.at(-1)!)}"]`);
      const r = el?.getBoundingClientRect() ?? new DOMRect(innerWidth / 2, innerHeight / 3, 1, 1);
      return attempt(() => api.share(paths, { x: r.x, y: r.y, width: r.width, height: r.height }));
    },
  },
  {
    id: "file.info",
    title: "Get Info",
    group: "File",
    shortcut: "mod+i",
    // A tag view has no folder of its own, but its selected items are real files.
    enabled: () => inFolder() || hasSelection(),
    run: () => attempt(() => api.getInfo(selected().length ? selected() : [cwd()])),
  },
  {
    id: "file.putBack",
    title: "Put Back",
    group: "File",
    enabled: () => inTrash() && returnable().length > 0,
    run: putBack,
  },
  { id: "file.emptyTrash", title: "Empty Trash…", group: "File", shortcut: "shift+mod+backspace", run: emptyTrash },
  {
    id: "file.trash",
    title: "Move to Trash",
    group: "File",
    shortcut: "mod+backspace",
    enabled: hasSelection,
    run: trashSelection,
  },

  // Edit
  { id: "edit.undo", title: "Undo", group: "Edit", shortcut: "mod+z", enabled: canUndo, run: () => step(true) },
  { id: "edit.redo", title: "Redo", group: "Edit", shortcut: "mod+shift+z", enabled: canRedo, run: () => step(false) },
  {
    id: "edit.copy",
    title: "Copy",
    group: "Edit",
    shortcut: "mod+c",
    enabled: hasSelection,
    run: async () => {
      await api.pasteboardWrite(selected());
      st().set({ cut: null });
    },
  },
  {
    id: "edit.cut",
    title: "Cut",
    group: "Edit",
    shortcut: "mod+x",
    enabled: hasSelection,
    run: async () => {
      await api.pasteboardWrite(selected());
      st().set({ cut: selected() });
    },
  },
  { id: "edit.paste", title: "Paste", group: "Edit", shortcut: "mod+v", enabled: inFolder, run: () => paste(false) },
  { id: "edit.moveHere", title: "Move Item Here", group: "Edit", shortcut: "alt+mod+v", enabled: inFolder, run: () => paste(true) },
  {
    id: "edit.copyPath",
    title: "Copy Path",
    group: "Edit",
    shortcut: "alt+mod+c",
    run: () => copyTargets((p) => p, "paths"),
  },
  {
    id: "edit.copyName",
    title: "Copy Name",
    group: "Edit",
    shortcut: "ctrl+mod+c",
    run: () => copyTargets(basename, "names"),
  },
  {
    id: "edit.selectAll",
    title: "Select All",
    group: "Edit",
    shortcut: "mod+a",
    run: () => st().select(useListing.getState().entries.map((e) => e.path)),
  },

  // View
  { id: "view.list", title: "as List", group: "View", shortcut: "mod+1", run: () => st().set({ view: "list" }) },
  { id: "view.grid", title: "as Icons", group: "View", shortcut: "mod+2", run: () => st().set({ view: "grid" }) },
  { id: "view.hidden", title: "Toggle Hidden Files", group: "View", shortcut: "mod+shift+.", run: () => st().toggle("showHidden") },
  { id: "view.preview", title: "Toggle Preview", group: "View", shortcut: "mod+shift+p", run: () => st().toggle("previewOpen") },
  { id: "view.terminal", title: "Toggle Terminal", group: "View", shortcut: "ctrl+`", alt: ["mod+j"], run: () => st().toggle("terminalOpen") },
  { id: "view.sortName", title: "Sort by Name", group: "View", shortcut: "ctrl+alt+mod+1", run: sortBy("name") },
  { id: "view.sortKind", title: "Sort by Kind", group: "View", shortcut: "ctrl+alt+mod+2", run: sortBy("kind") },
  { id: "view.sortModified", title: "Sort by Date Modified", group: "View", shortcut: "ctrl+alt+mod+3", run: sortBy("modified") },
  { id: "view.sortSize", title: "Sort by Size", group: "View", shortcut: "ctrl+alt+mod+4", run: sortBy("size") },
  { id: "view.reload", title: "Reload", group: "View", shortcut: "mod+r", run: () => reload() },

  // Git
  { id: "git.stage", title: "Stage", group: "Git", shortcut: "alt+mod+s", enabled: hasChanges, run: () => gitAction(api.gitStage) },
  { id: "git.unstage", title: "Unstage", group: "Git", shortcut: "alt+shift+mod+s", enabled: hasChanges, run: () => gitAction(api.gitUnstage) },
  { id: "git.discard", title: "Discard Changes…", group: "Git", enabled: hasChanges, run: discard },
  {
    id: "git.copyRelPath",
    title: "Copy Repository-Relative Path",
    group: "Git",
    shortcut: "alt+shift+mod+c",
    enabled: () => git() !== null,
    run: () => copyTargets((p) => repoRelative(p, git()!.root) ?? p, "paths"),
  },
  {
    id: "git.openRemote",
    title: "Open on Remote",
    group: "Git",
    enabled: () => git() !== null,
    run: async () => {
      const url = await api.gitRemoteUrl(selected()[0] ?? cwd());
      if (!url) return toast("This repository has no web remote", "error");
      await openUrl(url);
    },
  },

  // Open: the folder itself opens only when it's a real one; a selection always can.
  { id: "open.editor", title: "Open in Editor", group: "Open", shortcut: "mod+shift+o", enabled: () => inFolder() || hasSelection(), run: () => openIn(st().editor.trim() || "Visual Studio Code")() },
  { id: "open.vscode", title: "Open in VS Code", group: "Open", enabled: () => inFolder() || hasSelection(), run: openIn("Visual Studio Code") },
  { id: "open.cursor", title: "Open in Cursor", group: "Open", enabled: () => inFolder() || hasSelection(), run: openIn("Cursor") },
  { id: "open.zed", title: "Open in Zed", group: "Open", enabled: () => inFolder() || hasSelection(), run: openIn("Zed") },
  { id: "open.terminal", title: "Open in Terminal", group: "Open", shortcut: "alt+mod+t", enabled: inFolder, run: () => attempt(() => openPath(cwd(), st().terminalApp.trim() || "Terminal")) },
  {
    id: "open.finder",
    title: "Reveal in Finder",
    group: "Open",
    shortcut: "alt+mod+r",
    enabled: () => inFolder() || hasSelection(),
    run: () => attempt(() => revealItemInDir(selected()[0] ?? cwd())),
  },

  // Window
  { id: "app.settings", title: "Settings…", group: "App", shortcut: "mod+,", run: () => st().openSettings() },
  { id: "app.update", title: "Check for Updates…", group: "App", run: () => checkForUpdates(true) },
  { id: "window.newTab", title: "New Tab", group: "Window", shortcut: "mod+t", run: () => st().newTab() },
  { id: "window.closeTab", title: "Close Tab", group: "Window", shortcut: "mod+w", run: () => (st().tabs.length > 1 ? st().closeTab() : getCurrentWindow().close()) },
  {
    id: "window.reopenTab",
    title: "Reopen Closed Tab",
    group: "Window",
    shortcut: "mod+shift+t",
    enabled: () => st().closedTabs.length > 0,
    run: () => st().reopenTab(),
  },
  { id: "window.duplicateTab", title: "Duplicate Tab", group: "Window", run: () => st().duplicateTab() },
  { id: "window.nextTab", title: "Next Tab", group: "Window", shortcut: "ctrl+tab", alt: ["mod+shift+]"], run: () => st().cycleTab(1) },
  { id: "window.prevTab", title: "Previous Tab", group: "Window", shortcut: "ctrl+shift+tab", alt: ["mod+shift+["], run: () => st().cycleTab(-1) },
];

export const command = (id: string) => commands.find((c) => c.id === id)!;
/** Runs a command, surfacing any thrown or rejected error as a toast. */
export const run = (id: string) => exec(command(id));
const exec = (c: Command) =>
  void (async () => c.run())().catch((e: unknown) => toast(String(e), "error"));

let lastKey = { id: "", at: 0 };

/** Runs a command for a keystroke. Shortcuts are owned by the keydown handler. */
export function runFromKey(c: Command) {
  lastKey = { id: c.id, at: performance.now() };
  if (c.enabled?.() !== false) exec(c);
}

/**
 * Runs a command from the menu bar. A menu accelerator may also fire for a
 * keystroke the keydown handler already ran; skip that echo.
 */
export function runFromMenu(id: string) {
  if (lastKey.id === id && performance.now() - lastKey.at < 300) return;
  const c = command(id);
  if (c.enabled?.() !== false) exec(c);
}

let lookVisible = false;

/** The item's icon in the window, which Quick Look zooms from and back to; null when not visible. */
function iconRect(path: string) {
  const el = document.querySelector(`[data-path="${CSS.escape(path)}"]`);
  // The icon's fixed box, not the thumbnail inside it, which can be smaller.
  const r = (el?.querySelector("[data-icon]") ?? el)?.getBoundingClientRect();
  if (!r || (!r.width && !r.height) || r.bottom < 0 || r.top > innerHeight) return null;
  return { x: r.x, y: r.y, width: r.width, height: r.height };
}

/** Mirrors the current selection into the Quick Look panel. */
export async function quickLook(action: "toggle" | "update" | "close") {
  if (action === "update" && !lookVisible) return;
  const paths = selectedEntries().map((e) => e.path);
  // Open on, and follow, the selection cursor; only it is shown, so only it needs a zoom frame.
  const index = Math.max(0, paths.indexOf(selected().at(-1) ?? ""));
  const frames = paths.map((p, i) => (i === index ? iconRect(p) : null));
  lookVisible = (await attempt(() => api.quickLook(paths, frames, index, action))) ?? false;
}
