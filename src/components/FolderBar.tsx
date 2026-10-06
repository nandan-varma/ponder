import clsx from "clsx";
import { ChevronLeft, ChevronRight, GitBranch, LayoutGrid, List, ListFilter, Search, X } from "lucide-react";
import { useState } from "react";
import { run } from "../lib/commands";
import { useListing } from "../lib/listing";
import { ancestors, basename, tildify } from "../lib/path";
import { useActiveTab, useStore } from "../lib/store";
import { IconButton, Kbd } from "./ui";

/** Navigation, location and view controls for the folder in the card. */
export function FolderBar() {
  const tab = useActiveTab();
  const home = useStore((s) => s.home);
  const view = useStore((s) => s.view);
  const { back, forward, set } = useStore.getState();
  const git = useListing((l) => l.git);
  if (!tab) return null;

  return (
    <div className="flex h-12 shrink-0 items-center gap-1.5 border-b border-stroke px-2.5">
      <IconButton label="Back" shortcut="mod+[" disabled={!tab.back.length} onClick={back}>
        <ChevronLeft size={17} />
      </IconButton>
      <IconButton label="Forward" shortcut="mod+]" disabled={!tab.forward.length} onClick={forward}>
        <ChevronRight size={17} />
      </IconButton>

      <PathBar path={tab.path} home={home} />

      {git?.branch && (
        <span
          title={`Git repository at ${tildify(git.root, home)}`}
          className="flex h-6 max-w-40 shrink-0 items-center gap-1 rounded-md bg-accent-soft px-2 font-mono text-[11px] text-accent"
        >
          <GitBranch size={11} className="shrink-0" />
          <span className="truncate">{git.branch}</span>
        </span>
      )}

      <div className="min-w-2 flex-1" />

      <Filter />

      <div className="flex shrink-0 items-center rounded-lg bg-hover p-0.5">
        {(
          [
            ["list", List, "List", "mod+1"],
            ["grid", LayoutGrid, "Icons", "mod+2"],
          ] as const
        ).map(([v, Icon, label, key]) => (
          <button
            key={v}
            title={label}
            aria-pressed={view === v}
            onClick={() => set({ view: v })}
            className={clsx(
              "grid h-6 w-7 place-items-center rounded-md transition-all duration-150",
              view === v ? "bg-raised text-fg shadow-sm" : "text-faint hover:text-fg",
            )}
            data-shortcut={key}
          >
            <Icon size={14} />
          </button>
        ))}
      </div>

      <IconButton label="Find files" shortcut="mod+p" onClick={() => run("go.files")}>
        <Search size={15} />
      </IconButton>
    </div>
  );
}

function Filter() {
  const filter = useStore((s) => s.filter);
  const set = useStore((s) => s.set);
  const count = useListing((s) => s.entries.length);
  return (
    <label
      className={clsx(
        "group flex h-7 shrink items-center gap-1.5 rounded-lg px-2 transition-all duration-200 ease-out",
        filter ? "w-56 bg-hover ring-1 ring-accent/50" : "w-36 hover:bg-hover focus-within:w-56 focus-within:bg-hover",
      )}
    >
      <ListFilter size={13} className="shrink-0 text-faint" />
      <input
        id="folder-filter"
        value={filter}
        onChange={(e) => set({ filter: e.target.value })}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") {
            set({ filter: "" });
            e.currentTarget.blur();
          }
          if (e.key === "Enter" || e.key === "ArrowDown") {
            e.currentTarget.blur();
            run("edit.selectFirst");
          }
        }}
        placeholder="Filter"
        spellCheck={false}
        className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-faint"
      />
      {filter ? (
        <>
          <span className="shrink-0 text-[11px] text-faint tabular-nums">{count}</span>
          <button aria-label="Clear filter" onClick={() => set({ filter: "" })} className="text-faint hover:text-fg">
            <X size={12} />
          </button>
        </>
      ) : (
        <Kbd shortcut="/" className="opacity-0 transition-opacity group-hover:opacity-100" />
      )}
    </label>
  );
}

function PathBar({ path, home }: { path: string; home: string }) {
  const navigate = useStore((s) => s.navigate);
  const [editing, setEditing] = useState(false);
  // Inside home, the trail starts at `~`.
  const inHome = home !== "" && (path === home || path.startsWith(home + "/"));
  const crumbs = ancestors(path).filter((p) => !inHome || p.startsWith(home));

  if (editing) {
    return (
      <input
        autoFocus
        defaultValue={tildify(path, home)}
        spellCheck={false}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") setEditing(false);
          if (e.key === "Enter") {
            const v = e.currentTarget.value.trim().replace(/^~(?=\/|$)/, home);
            navigate(v.replace(/(.)\/+$/, "$1"));
            setEditing(false);
          }
        }}
        className="h-7 min-w-0 flex-[0_1_480px] rounded-lg bg-hover px-2.5 font-mono text-xs ring-1 ring-accent/60 outline-none select-text"
      />
    );
  }

  return (
    <nav onDoubleClick={() => setEditing(true)} title="Double-click to type a path" className="ml-1 flex min-w-0 shrink items-center overflow-hidden">
      {crumbs.map((p, i) => {
        const last = i === crumbs.length - 1;
        return (
          <span key={p} className={clsx("flex min-w-0 items-center", !last && "shrink-[3]")}>
            {i > 0 && <span className="mx-0.5 shrink-0 text-faint">/</span>}
            <button
              data-drop={p}
              onClick={() => navigate(p)}
              className={clsx(
                "truncate rounded-md px-1.5 py-0.5 transition-colors hover:bg-hover",
                last ? "text-[13px] font-semibold text-fg" : "text-[13px] text-muted hover:text-fg",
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
