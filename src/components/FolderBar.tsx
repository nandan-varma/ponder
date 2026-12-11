import clsx from "clsx";
import { ChevronLeft, ChevronRight, GitBranch, LayoutGrid, List } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useDropTarget } from "../lib/dnd";
import { gitTitle } from "../lib/git";
import { glyphs } from "../lib/keys";
import { useListing } from "../lib/listing";
import { ancestors, basename, completePath, dirname, tildify, untildify } from "../lib/path";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { api, isApp, isDir } from "../lib/api";
import { popupMenu, type Item } from "../lib/menu";
import { attempt, toast } from "../lib/toast";
import { tagName, useActiveTab, useStore } from "../lib/store";
import { tagCss, tagLabels } from "../lib/tags";
import { SearchField } from "./Search";
import { IconButton } from "./ui";

/** Navigation, location and view controls for the folder in the card. */
export function FolderBar() {
  const tab = useActiveTab();
  const home = useStore((s) => s.home);
  const view = useStore((s) => s.view);
  const { back, forward, set } = useStore.getState();
  const git = useListing((l) => l.git);
  if (!tab) return null;

  return (
    <div className="flex h-12 shrink-0 items-center gap-1.5 glass-divider-bottom px-2.5">
      <IconButton label="Back" shortcut="mod+[" disabled={!tab.back.length} onClick={back} onContextMenu={() => historyMenu(-1)}>
        <ChevronLeft size={17} />
      </IconButton>
      <IconButton label="Forward" shortcut="mod+]" disabled={!tab.forward.length} onClick={forward} onContextMenu={() => historyMenu(1)}>
        <ChevronRight size={17} />
      </IconButton>

      <PathBar path={tab.path} home={home} />

      {/* Fixed slot: the path bar doesn't re-truncate when the repository's branch arrives. */}
      <span className="flex h-6 w-32 shrink-0 items-center">
        {git?.branch && (
          <span
            title={gitTitle(git, tildify(git.root, home))}
            className="flex h-6 max-w-full items-center gap-1 rounded-md bg-accent-soft px-2 font-mono text-caption text-fg [animation:fade_150ms_ease-out]"
          >
            <GitBranch size={11} className="shrink-0 text-accent" />
            <span className="truncate">{git.branch}</span>
            {git.dirty > 0 && <span className="shrink-0 text-muted">●{git.dirty}</span>}
            {!!git.ahead && <span className="shrink-0">↑{git.ahead}</span>}
            {!!git.behind && <span className="shrink-0">↓{git.behind}</span>}
          </span>
        )}
      </span>

      <div className="min-w-2 flex-1" />

      <SearchField />

      <div className="flex shrink-0 items-center rounded-lg bg-hover p-0.5">
        {(
          [
            ["list", List, "List", "mod+1"],
            ["grid", LayoutGrid, "Icons", "mod+2"],
          ] as const
        ).map(([v, Icon, label, key]) => (
          <button
            key={v}
            title={`${label}  ${glyphs(key)}`}
            aria-label={label}
            aria-pressed={view === v}
            onClick={() => set({ view: v })}
            className={clsx(
              "grid h-6 w-7 place-items-center rounded-md transition-all duration-150",
              view === v ? "glass-control-active text-fg" : "text-faint hover:text-fg",
            )}
          >
            <Icon size={14} />
          </button>
        ))}
      </div>

    </div>
  );
}

function PathBar({ path, home }: { path: string; home: string }) {
  const { navigate, newTab } = useStore.getState();
  // Breadcrumbs are drop targets but never spring-load (that would navigate under the drag).
  const dropTarget = useDropTarget();
  const editing = useStore((s) => s.pathEditing);
  // Inside home, the trail starts at `~`.
  const inHome = home !== "" && (path === home || path.startsWith(home + "/"));
  const crumbs = ancestors(path).filter((p) => !inHome || p.startsWith(home));

  if (editing) return <PathField path={path} home={home} />;

  const tag = tagName(path);
  if (tag !== undefined) return <TagCrumb name={tag} />;

  return (
    <nav onDoubleClick={() => useStore.getState().set({ pathEditing: true })} title={`Double-click to type a path  ${glyphs("mod+shift+g")}`} className="ml-1 flex min-w-0 shrink items-center overflow-hidden">
      {crumbs.map((p, i) => {
        const last = i === crumbs.length - 1;
        return (
          <span key={p} className={clsx("flex min-w-0 items-center", !last && "shrink-[3]")}>
            {i > 0 && (
              <button
                title={`Folders in ${basename(crumbs[i - 1]!)}`}
                aria-label={`Folders in ${basename(crumbs[i - 1]!)}`}
                onClick={(e) => void foldersMenu(crumbs[i - 1]!, e.currentTarget)}
                className="mx-px shrink-0 rounded px-0.5 text-faint transition-colors hover:bg-hover hover:text-fg"
              >
                /
              </button>
            )}
            <button
              data-drop={p}
              title={p}
              onClick={(e) => (e.metaKey ? newTab(p) : navigate(p))}
              onAuxClick={(e) => e.button === 1 && newTab(p)}
              onContextMenu={(e) => {
                e.preventDefault();
                void crumbMenu(p);
              }}
              className={clsx(
                "truncate rounded-md px-1.5 py-0.5 transition-colors hover:bg-hover",
                last ? "text-body font-semibold text-fg" : "text-body text-muted hover:text-fg",
                dropTarget === p && "bg-accent-soft text-fg",
              )}
            >
              {p === home ? "~" : basename(p)}
            </button>
          </span>
        );
      })}
    </nav>
  );
}

/** A tag view's title: its Finder color and name. */
function TagCrumb({ name }: { name: string }) {
  const [color, setColor] = useState(0);
  useEffect(() => void tagLabels().then((ts) => setColor(ts.find((t) => t.name === name)?.color ?? 0)), [name]);
  return (
    <span className="ml-1 flex min-w-0 items-center gap-2 px-1.5 text-body font-semibold">
      <span className={clsx("size-2.5 shrink-0 rounded-full", !color && "border-[1.5px] border-muted")} style={{ background: tagCss(color) ?? undefined }} />
      <span className="truncate">{name}</span>
    </span>
  );
}

/** Back or forward history as a menu, nearest first. */
function historyMenu(dir: -1 | 1) {
  const { tabs, activeId, home, go } = useStore.getState();
  const tab = tabs.find((t) => t.id === activeId);
  if (!tab) return;
  const list = dir < 0 ? tab.back.toReversed() : tab.forward;
  void popupMenu(
    list.slice(0, 20).map((p, i) => ({
      text: p === home ? "Home" : basename(p),
      action: () => go(dir * (i + 1)),
    })),
  );
}

/** Subfolders of `dir`, to jump sideways from the path bar. */
async function foldersMenu(dir: string, anchor: HTMLElement) {
  anchor.blur();
  const entries = await attempt(() => api.listDir(dir));
  if (!entries) return;
  const { showHidden, navigate } = useStore.getState();
  const dirs = entries
    .filter((e) => isDir(e) && !isApp(e) && (showHidden || !e.hidden))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }))
    .slice(0, 300);
  const items: Item[] = dirs.length
    ? dirs.map((e) => ({ text: e.name, action: () => navigate(e.path) }))
    : [{ text: "No folders", enabled: false }];
  await popupMenu(items);
}

async function crumbMenu(path: string) {
  const { navigate, newTab, togglePin, pinned } = useStore.getState();
  await popupMenu([
    { text: "Open", action: () => navigate(path) },
    { text: "Open in New Tab", action: () => newTab(path) },
    { text: pinned.includes(path) ? "Unpin Folder" : "Pin Folder", action: () => togglePin(path) },
    { item: "Separator" },
    { text: "Copy Path", action: () => void writeText(path) },
  ]);
}

/** Go to Folder: a typed path with Tab completion. A file path opens its folder with the file selected. */
function PathField({ path, home }: { path: string; home: string }) {
  const [matches, setMatches] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const close = () => useStore.getState().set({ pathEditing: false });

  const complete = async (el: HTMLInputElement) => {
    const typed = el.value;
    const cut = typed.lastIndexOf("/") + 1;
    const dir = untildify(typed.slice(0, cut) || "/", home) || "/";
    const entries = (await api.listDir(dir).catch(() => null)) ?? [];
    if (el.value !== typed) return; // typed on meanwhile
    const r = completePath(typed, entries.filter(isDir).map((e) => e.name).sort((a, b) => a.localeCompare(b)));
    el.value = r.value;
    setMatches(r.matches.length > 1 ? r.matches : []);
  };

  const go = async (typed: string) => {
    const target = untildify(typed, home);
    if (!target.startsWith("/")) return toast(`Not an absolute path: ${typed}`, "error");
    const entry = await attempt(() => api.stat(target));
    if (!entry) return;
    close();
    const { navigate } = useStore.getState();
    if (isDir(entry)) navigate(target);
    else navigate(dirname(target), target);
  };

  return (
    <div className="relative flex min-w-0 flex-[0_1_480px]">
      <input
        ref={input}
        autoFocus
        defaultValue={tildify(path, home) + (path === "/" ? "" : "/")}
        spellCheck={false}
        aria-label="Go to folder"
        onBlur={close}
        onChange={() => setMatches([])}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") close();
          if (e.key === "Tab") {
            e.preventDefault();
            void complete(e.currentTarget);
          }
          if (e.key === "Enter") void go(e.currentTarget.value);
        }}
        className="h-7 w-full min-w-0 rounded-lg bg-hover px-2.5 font-mono text-xs ring-1 ring-focus/60 outline-none select-text"
      />
      {matches.length > 0 && (
        <ul className="absolute top-8 left-0 z-30 max-h-64 w-full overflow-y-auto rounded-lg border border-stroke bg-popover p-1 font-mono text-xs shadow-popover">
          {matches.map((m) => (
            <li key={m}>
              <button
                // Keep focus in the field.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const el = input.current!;
                  el.value = el.value.slice(0, el.value.lastIndexOf("/") + 1) + m + "/";
                  setMatches([]);
                  el.focus();
                }}
                className="w-full truncate rounded-md px-2 py-1 text-left hover:bg-hover"
              >
                {m}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
