import clsx from "clsx";
import { Command, PanelRight, Plus, SquareTerminal, X } from "lucide-react";
import { run } from "../lib/commands";
import { basename } from "../lib/path";
import { useStore } from "../lib/store";
import { IconButton, Kbd } from "./ui";

/** Window chrome: tabs live here, beside the traffic lights, like a browser. */
export function TitleBar() {
  const tabs = useStore((s) => s.tabs);
  const activeId = useStore((s) => s.activeId);
  const home = useStore((s) => s.home);
  const sidebarWidth = useStore((s) => s.sidebarWidth);
  const previewOpen = useStore((s) => s.previewOpen);
  const terminalOpen = useStore((s) => s.terminalOpen);
  const { selectTab, closeTab, newTab, toggle } = useStore.getState();

  return (
    <header data-tauri-drag-region className="flex h-11 shrink-0 items-center gap-2 pr-2">
      {/* Clears the traffic lights and lines tabs up with the content card. */}
      <div data-tauri-drag-region style={{ width: sidebarWidth }} className="shrink-0" />

      <div data-tauri-drag-region className="flex min-w-0 flex-1 items-center gap-1">
        {tabs.map((t) => {
          const active = t.id === activeId;
          return (
            <div
              key={t.id}
              role="tab"
              aria-selected={active}
              title={t.path}
              onMouseDown={(e) => (e.button === 1 ? closeTab(t.id) : selectTab(t.id))}
              className={clsx(
                "group relative flex h-7 max-w-48 min-w-0 flex-1 items-center rounded-lg pr-6 pl-3 text-xs transition-colors duration-150",
                active ? "bg-raised text-fg" : "text-muted hover:bg-hover hover:text-fg",
              )}
            >
              <span className="truncate">{t.path === home ? "Home" : basename(t.path)}</span>
              {tabs.length > 1 && (
                <button
                  aria-label="Close tab"
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    closeTab(t.id);
                  }}
                  className="absolute right-1 grid size-5 place-items-center rounded-md text-faint opacity-0 transition-opacity group-hover:opacity-100 hover:bg-hover hover:text-fg"
                >
                  <X size={11} />
                </button>
              )}
            </div>
          );
        })}
        <IconButton label="New tab" shortcut="mod+t" onClick={() => newTab()} className="size-6">
          <Plus size={14} />
        </IconButton>
        <div data-tauri-drag-region className="h-full min-w-6 flex-1" />
      </div>

      <button
        onClick={() => run("go.commands")}
        className="flex h-7 items-center gap-2 rounded-lg px-2.5 text-xs text-muted transition-colors hover:bg-hover hover:text-fg"
      >
        <Command size={13} />
        Commands
        <Kbd shortcut="mod+k" />
      </button>
      <IconButton label="Terminal" shortcut="ctrl+`" active={terminalOpen} onClick={() => toggle("terminalOpen")}>
        <SquareTerminal size={15} />
      </IconButton>
      <IconButton label="Preview" shortcut="mod+shift+p" active={previewOpen} onClick={() => toggle("previewOpen")}>
        <PanelRight size={15} />
      </IconButton>
    </header>
  );
}
