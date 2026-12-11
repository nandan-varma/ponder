import clsx from "clsx";
import { Eye, FileCog, FolderOpen, Info, PanelLeft, RotateCcw, Search as SearchIcon, TerminalSquare } from "lucide-react";
import { useState } from "react";
import { matchingPages } from "../lib/settingsSearch";
import { SETTINGS_KEYS } from "../lib/store";
import { AboutPage } from "./settings/about";
import { AdvancedPage } from "./settings/advanced";
import { AppearancePage } from "./settings/appearance";
import { FilesPage } from "./settings/files";
import { SearchPage } from "./settings/search";
import { SidebarPage } from "./settings/sidebar";
import { ToolsPage } from "./settings/tools";
import { resetKeys, useChanged } from "./settings/ui";

/**
 * One entry per page. `terms` feeds the search field: the words a person would look
 * for, including each row's label and hints, since the pages render their own text.
 */
const PAGES = [
  { id: "appearance", label: "Appearance", icon: Eye, Page: AppearancePage, terms: "theme mode system light dark surface tone strength hue saturation accent color glass blur tint opacity window text size density rows spacing" },
  { id: "files", label: "Files", icon: FolderOpen, Page: FilesPage, terms: "default view list icons sort order ascending descending folders first hidden files dates timestamps size units decimal binary git status badges thumbnails preview pane columns new tabs trash confirm spring-loaded folders" },
  { id: "search", label: "Search", icon: SearchIcon, Page: SearchPage, terms: "file contents recent searches hidden results gitignore match clear queries" },
  { id: "sidebar", label: "Sidebar", icon: PanelLeft, Page: SidebarPage, terms: "sections pinned places tags recent volumes hide show unpin reorder" },
  { id: "tools", label: "Tools", icon: TerminalSquare, Page: ToolsPage, terms: "editor vs code cursor zed sublime iterm ghostty warp wezterm terminal shell font size apps" },
  { id: "advanced", label: "Advanced", icon: FileCog, Page: AdvancedPage, terms: "settings file json log reveal edit reset dotfiles path" },
  { id: "about", label: "About & help", icon: Info, Page: AboutPage, terms: "version updates check automatically full disk access privacy introduction getting started show guide help relaunch" },
] as const;

type PageId = (typeof PAGES)[number]["id"];

/** The Settings tab. Everything here is also in `~/.ponder/settings.json`. */
export function Settings() {
  const [page, setPage] = useState<PageId>("appearance");
  const [query, setQuery] = useState("");
  const results = matchingPages(PAGES, query);
  const Body = (PAGES.find((p) => p.id === page) ?? PAGES[0]).Page;
  const open = (id: PageId) => {
    setPage(id);
    setQuery("");
  };
  return (
    <div className="flex min-h-0 flex-1">
      <nav aria-label="Settings" className="flex w-48 shrink-0 flex-col gap-0.5 glass-divider-right p-2">
        <label className="relative mx-0.5 mb-1 block">
          <SearchIcon size={12} className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-faint" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && results[0]) open(results[0].id);
              else if (e.key === "Escape") setQuery("");
              else return;
              e.stopPropagation();
            }}
            placeholder="Search settings"
            aria-label="Search settings"
            spellCheck={false}
            autoComplete="off"
            className="h-7 w-full rounded-md border border-stroke bg-hover pr-2 pl-7 text-xs text-fg outline-none placeholder:text-faint focus-visible:border-focus/70"
          />
        </label>
        {results.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => open(id)}
            aria-current={page === id ? "page" : undefined}
            className={clsx(
              // Every item carries a border, so selecting one never shifts the layout.
              "flex h-8 items-center gap-2.5 rounded-lg border px-2.5 text-left text-body whitespace-nowrap",
              page === id && !query ? "glass-sidebar-active text-fg" : "border-transparent text-muted hover:bg-hover hover:text-fg",
            )}
          >
            <Icon size={15} strokeWidth={1.75} className="shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        ))}
        {!results.length && <p className="px-2.5 py-2 text-caption text-faint">No settings match “{query}”.</p>}
        <ResetAll />
      </nav>
      <div key={page} className="min-h-0 flex-1 overflow-y-auto px-8 pb-10 [scrollbar-gutter:stable]">
        <div className="mx-auto max-w-2xl"><Body /></div>
      </div>
    </div>
  );
}

/** Resets every setting after a second click, so a stray click does nothing. */
function ResetAll() {
  const changed = useChanged(SETTINGS_KEYS);
  const [armed, setArmed] = useState(false);
  if (!changed) return null;
  return (
    <button
      onClick={() => (armed ? (resetKeys(SETTINGS_KEYS), setArmed(false)) : setArmed(true))}
      onBlur={() => setArmed(false)}
      className={clsx("mt-auto flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-left text-xs", armed ? "bg-danger/15 text-danger" : "text-muted hover:bg-hover hover:text-fg")}
    >
      <RotateCcw size={13} className="shrink-0" />
      {armed ? "Click again to reset all" : "Reset all settings"}
    </button>
  );
}
