import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import clsx from "clsx";
import { Eye, FileCog, FolderOpen, LifeBuoy, PanelLeft, RotateCcw, Search, TerminalSquare } from "lucide-react";
import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { openPrivacySettings } from "../lib/api";
import { COLUMNS, COLUMN_IDS, DEFAULT_COLUMNS, toggleColumn } from "../lib/columns";
import type { SortKey } from "../lib/format";
import { basename, tildify } from "../lib/path";
import { settingsPath } from "../lib/settingsFile";
import { FONT_SIZE, SETTINGS_KEYS, useStore, type SectionId } from "../lib/store";
import { attempt } from "../lib/toast";
import { SECTIONS } from "./Sidebar";
import { Button } from "./ui";

const EDITORS = ["Visual Studio Code", "Cursor", "Zed", "Sublime Text"];
const TERMINALS = ["Terminal", "iTerm", "Ghostty", "Warp", "WezTerm"];
const ACCENTS: [string, number][] = [["Blue", 211], ["Purple", 265], ["Pink", 330], ["Red", 4], ["Orange", 28], ["Green", 145], ["Teal", 180]];

const PAGES = [
  { id: "appearance", label: "Appearance", icon: Eye },
  { id: "files", label: "Files", icon: FolderOpen },
  { id: "search", label: "Search", icon: Search },
  { id: "sidebar", label: "Sidebar", icon: PanelLeft },
  { id: "tools", label: "Tools", icon: TerminalSquare },
  { id: "advanced", label: "Advanced", icon: FileCog },
  { id: "help", label: "Access & help", icon: LifeBuoy },
] as const;
type Page = (typeof PAGES)[number]["id"];

/** The Settings tab. Everything here is also in `~/.ponder/settings.json`. */
export function Settings() {
  const [page, setPage] = useState<Page>("appearance");
  return (
    <div className="flex min-h-0 flex-1">
      <nav aria-label="Settings" className="flex w-48 shrink-0 flex-col gap-0.5 glass-divider-right p-2">
        {PAGES.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setPage(id)}
            aria-current={page === id ? "page" : undefined}
            className={clsx(
              // Every item carries a border, so selecting one never shifts the layout.
              "flex h-8 items-center gap-2.5 rounded-lg border px-2.5 text-left text-body whitespace-nowrap",
              page === id ? "glass-sidebar-active text-fg" : "border-transparent text-muted hover:bg-hover hover:text-fg",
            )}
          >
            <Icon size={15} strokeWidth={1.75} className="shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </nav>
      <div key={page} className="min-h-0 flex-1 overflow-y-auto px-8 pb-10">
        <div className="mx-auto max-w-2xl">{PAGE[page]()}</div>
      </div>
    </div>
  );
}

const PAGE: Record<Page, () => React.ReactNode> = {
  appearance: Appearance,
  files: Files,
  search: SearchPage,
  sidebar: SidebarPage,
  tools: Tools,
  advanced: Advanced,
  help: Help,
};

/** The settings a page shows, without re-rendering on selection, listing or drag updates. */
const useSettings = () =>
  useStore(useShallow((s) => ({ ...Object.fromEntries(SETTINGS_KEYS.map((k) => [k, s[k]])), set: s.set }) as Pick<typeof s, (typeof SETTINGS_KEYS)[number] | "set">));

function Appearance() {
  const s = useSettings();
  return (
    <>
      <Title title="Appearance" description="How Ponder looks on your desktop." />
      <Group title="Theme">
        <Row label="Mode">
          <Segmented label="Mode" value={s.appearance} options={{ system: "System", light: "Light", dark: "Dark" }} onChange={(appearance) => s.set({ appearance })} />
        </Row>
        <Row label="Accent color">
          <div role="radiogroup" aria-label="Accent color" className="flex gap-1.5">
            {ACCENTS.map(([name, hue]) => (
              <button
                key={name}
                role="radio"
                aria-checked={s.accentHue === hue}
                aria-label={name}
                title={name}
                onClick={() => s.set({ accentHue: hue })}
                style={{ background: `hsl(${hue} 80% 55%)` }}
                className={clsx("size-5 rounded-full ring-offset-2 ring-offset-card", s.accentHue === hue && "ring-2 ring-fg/60")}
              />
            ))}
          </div>
        </Row>
      </Group>
      <Group title="Window">
        <Row label="Glass blur" control>
          <Range value={s.blur} min={0} max={60} step={1} onChange={(blur) => s.set({ blur })} format={String} />
        </Row>
        <Row label="Tint" hint="How opaque surfaces are over the blur." control>
          <Range value={s.tint} min={0.5} max={1.15} step={0.05} onChange={(tint) => s.set({ tint })} format={(v) => `${Math.round(v * 100)}%`} />
        </Row>
      </Group>
      <Group title="Text and spacing">
        <Row label="Text size" control>
          <Range value={s.fontSize} min={FONT_SIZE.min} max={FONT_SIZE.max} step={1} onChange={(fontSize) => s.set({ fontSize })} format={(v) => `${v}px`} />
        </Row>
        <Row label="Density">
          <Segmented label="Density" value={s.density} options={{ compact: "Compact", comfortable: "Comfortable" }} onChange={(density) => s.set({ density })} />
        </Row>
      </Group>
    </>
  );
}

function Files() {
  const s = useSettings();
  return (
    <>
      <Title title="Files" description="How folders are listed and what file actions do." />
      <Group title="Browsing">
        <Row label="Default view">
          <Segmented label="Default view" value={s.defaultView} options={{ list: "List", grid: "Icons" }} onChange={(defaultView) => s.set({ defaultView, view: defaultView })} />
        </Row>
        <Row label="Sort by">
          <Select value={s.sort.key} onChange={(key) => s.set({ sort: { ...s.sort, key: key as SortKey } })}
            options={{ name: "Name", modified: "Date modified", created: "Date created", size: "Size", kind: "Kind", ext: "Extension" }} />
        </Row>
        <Row label="Order">
          <Segmented label="Order" value={s.sort.asc ? "asc" : "desc"} options={{ asc: "Ascending", desc: "Descending" }} onChange={(o) => s.set({ sort: { ...s.sort, asc: o === "asc" } })} />
        </Row>
        <Row label="Folders first" control>
          <Switch checked={s.foldersFirst} onChange={(foldersFirst) => s.set({ foldersFirst })} />
        </Row>
        <Row label="Show hidden files" hint="⇧⌘. toggles this anywhere." control>
          <Switch checked={s.showHidden} onChange={(showHidden) => s.set({ showHidden })} />
        </Row>
        <Row label="Dates">
          <Segmented label="Dates" value={s.dateFormat} options={{ relative: "2h ago", absolute: "Full date" }} onChange={(dateFormat) => s.set({ dateFormat })} />
        </Row>
        <Row label="Git status badges" control>
          <Switch checked={s.gitBadges} onChange={(gitBadges) => s.set({ gitBadges })} />
        </Row>
        <Row label="Image thumbnails" hint="In the icon view." control>
          <Switch checked={s.thumbnails} onChange={(thumbnails) => s.set({ thumbnails })} />
        </Row>
        <Row label="Preview pane" hint="⇧⌘P toggles this anywhere." control>
          <Switch checked={s.previewOpen} onChange={(previewOpen) => s.set({ previewOpen })} />
        </Row>
      </Group>
      <Group title="List columns" action={<Reset onClick={() => s.set({ columns: DEFAULT_COLUMNS, columnWidths: {} })} />}>
        {COLUMN_IDS.map((id) => (
          <Row key={id} label={COLUMNS[id].label} control>
            <Switch checked={s.columns.includes(id)} onChange={() => s.set({ columns: toggleColumn(s.columns, id) })} />
          </Row>
        ))}
        <Note>Name is always shown. Drag column headers to reorder or resize them.</Note>
      </Group>
      <Group title="Actions">
        <Row label="New tabs open in">
          <Segmented label="New tabs open in" value={s.newTabFolder} options={{ current: "Current folder", home: "Home" }} onChange={(newTabFolder) => s.set({ newTabFolder })} />
        </Row>
        <Row label="Confirm before moving to Trash" hint="Trashing can always be undone with ⌘Z." control>
          <Switch checked={s.confirmTrash} onChange={(confirmTrash) => s.set({ confirmTrash })} />
        </Row>
      </Group>
    </>
  );
}

function SearchPage() {
  const s = useSettings();
  const recent = useStore((st) => st.recentSearches.length);
  return (
    <>
      <Title title="Search" description="What ⌘F looks through beyond the current folder." />
      <Group title="Results">
        <Row label="Search file contents" hint="Queries of three or more characters also match text inside files." control>
          <Switch checked={s.searchContents} onChange={(searchContents) => s.set({ searchContents })} />
        </Row>
        <Row label="Include hidden files" hint="Follows Show hidden files." control>
          <Switch checked={s.showHidden} onChange={(showHidden) => s.set({ showHidden })} />
        </Row>
        <Row label="Recent searches" hint={recent ? `${recent} saved` : "None saved"}>
          <Button disabled={!recent} onClick={() => s.set({ recentSearches: [] })}>Clear</Button>
        </Row>
      </Group>
      <Note>Filter with ext:ts, kind:image, size:&gt;10mb or modified:&lt;7d. Folders in .gitignore, node_modules and build output are skipped.</Note>
    </>
  );
}

function SidebarPage() {
  const s = useSettings();
  const toggle = (id: SectionId) =>
    s.set({ hiddenSections: s.hiddenSections.includes(id) ? s.hiddenSections.filter((x) => x !== id) : [...s.hiddenSections, id] });
  return (
    <>
      <Title title="Sidebar" description="What appears beside your files." />
      <Group title="Sections">
        {(Object.keys(SECTIONS) as SectionId[]).map((id) => (
          <Row key={id} label={SECTIONS[id]} control>
            <Switch checked={!s.hiddenSections.includes(id)} onChange={() => toggle(id)} />
          </Row>
        ))}
      </Group>
      {s.pinned.length > 0 && (
        <Group title="Pinned" action={<Reset label="Unpin all" onClick={() => s.set({ pinned: [] })} />}>
          {s.pinned.map((p) => (
            <Row key={p} label={basename(p) || p} hint={p}>
              <Button onClick={() => s.set({ pinned: s.pinned.filter((x) => x !== p) })}>Unpin</Button>
            </Row>
          ))}
        </Group>
      )}
      {s.hiddenPlaces.length > 0 && (
        <Group title="Hidden places" action={<Reset label="Show all" onClick={() => s.set({ hiddenPlaces: [] })} />}>
          {s.hiddenPlaces.map((p) => (
            <Row key={p} label={basename(p) || p} hint={p}>
              <Button onClick={() => s.set({ hiddenPlaces: s.hiddenPlaces.filter((x) => x !== p) })}>Show</Button>
            </Row>
          ))}
        </Group>
      )}
    </>
  );
}

function Tools() {
  const s = useSettings();
  return (
    <>
      <Title title="Tools" description="The apps Ponder hands files and folders to." />
      <Group title="Editor">
        <Row label="Open in Editor" hint="⇧⌘O. Any app name works.">
          <AppField value={s.editor} presets={EDITORS} onChange={(editor) => s.set({ editor })} />
        </Row>
      </Group>
      <Group title="Terminal">
        <Row label="Open in Terminal" hint="⌥⌘T opens the current folder here.">
          <AppField value={s.terminalApp} presets={TERMINALS} onChange={(terminalApp) => s.set({ terminalApp })} />
        </Row>
        <Row label="Built-in terminal shell" hint="Absolute path to an installed shell.">
          <input value={s.shell} spellCheck={false} onChange={(e) => s.set({ shell: e.target.value })} className={clsx(field, "font-mono")} />
        </Row>
        <Row label="Built-in terminal font size" control>
          <Range value={s.terminalFontSize} min={9} max={20} step={1} onChange={(terminalFontSize) => s.set({ terminalFontSize })} format={(v) => `${v}px`} />
        </Row>
      </Group>
    </>
  );
}

function Advanced() {
  const home = useStore((s) => s.home);
  const editor = useStore((s) => s.editor);
  const file = settingsPath(home);
  const reset = () => {
    const defaults = useStore.getInitialState();
    useStore.getState().set(Object.fromEntries(SETTINGS_KEYS.map((k) => [k, defaults[k]])));
  };
  return (
    <>
      <Title title="Advanced" description="Settings are a plain file you can edit, diff and sync with your dotfiles." />
      <Group title="Settings file">
        <Row label={<span className="font-mono">{tildify(file, home)}</span>} hint="Edits made by hand apply as soon as you save.">
          <div className="flex gap-1.5">
            <Button onClick={() => void attempt(() => openPath(file, editor))}>Edit</Button>
            <Button onClick={() => void attempt(() => revealItemInDir(file))}>Reveal</Button>
          </div>
        </Row>
        <Row label="Reset all settings" hint="Tabs, pins and history stay.">
          <Button onClick={reset}>Reset</Button>
        </Row>
      </Group>
    </>
  );
}

function Help() {
  return (
    <>
      <Title title="Access & help" description="macOS file access and the first-run guide." />
      <Group title="File access">
        <Row label="Full Disk Access" hint="Optional. macOS may ask for individual folders when you open them.">
          <Button onClick={() => void attempt(openPrivacySettings)}>Open System Settings</Button>
        </Row>
      </Group>
      <Group title="Getting started">
        <Row label="Introduction" hint="Show the walkthrough again.">
          <Button onClick={() => useStore.getState().set({ onboardingComplete: false })}>Show guide</Button>
        </Row>
      </Group>
    </>
  );
}

const field = "h-7 w-48 rounded-md border border-stroke bg-hover px-2 text-xs text-fg outline-none focus-visible:border-accent/70";

function Title({ title, description }: { title: string; description: string }) {
  return (
    <header className="pt-7 pb-1">
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="mt-1 text-body text-muted">{description}</p>
    </header>
  );
}

function Group({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="pt-6">
      <div className="flex h-6 items-center justify-between pb-1.5">
        <h3 className="text-xs font-semibold text-muted">{title}</h3>
        {action}
      </div>
      <div className="divide-y divide-stroke rounded-xl border border-stroke bg-hover/30 shadow-[inset_0_1px_0_var(--glass-edge)]">{children}</div>
    </section>
  );
}

/** One setting. `control` rows are a <label>, so clicking the text toggles or focuses the control. */
function Row({ label, hint, control, children }: { label: React.ReactNode; hint?: string; control?: boolean; children: React.ReactNode }) {
  const Tag = control ? "label" : "div";
  return (
    <Tag className="flex min-h-12 items-center gap-4 px-4 py-2 text-body">
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {hint && <span className="block truncate text-caption text-muted">{hint}</span>}
      </span>
      {children}
    </Tag>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-2.5 text-caption text-muted">{children}</p>;
}

function Reset({ label = "Reset", onClick }: { label?: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex items-center gap-1 rounded-md px-2 py-0.5 text-xs text-accent hover:bg-hover">
      <RotateCcw size={11} /> {label}
    </button>
  );
}

/** A preset app, or any other app name typed in. */
function AppField({ value, presets, onChange }: { value: string; presets: string[]; onChange: (v: string) => void }) {
  const [custom, setCustom] = useState(!presets.includes(value));
  return (
    <div className="flex gap-1.5">
      {custom && <input value={value} autoFocus placeholder="App name" spellCheck={false} onChange={(e) => onChange(e.target.value)} className={clsx(field, "w-36")} />}
      <Select
        value={custom ? "" : value}
        onChange={(v) => {
          setCustom(v === "");
          if (v) onChange(v);
        }}
        options={{ ...Object.fromEntries(presets.map((p) => [p, p])), "": "Other…" }}
        className={custom ? "w-28" : undefined}
      />
    </div>
  );
}

function Select({ value, options, onChange, className }: { value: string; options: Record<string, string>; onChange: (v: string) => void; className?: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={clsx(field, className)}>
      {Object.entries(options).map(([k, label]) => (
        <option key={k} value={k}>{label}</option>
      ))}
    </select>
  );
}

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Record<T, string>; onChange: (v: T) => void }) {
  const keys = Object.keys(options) as T[];
  // Radio-group keys: arrows move the selection and focus together; only the checked option is tabbable.
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    const i = (keys.indexOf(value) + step + keys.length) % keys.length;
    onChange(keys[i]!);
    (e.currentTarget.children[i] as HTMLElement | undefined)?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className="flex shrink-0 rounded-lg bg-hover p-0.5">
      {keys.map((k) => (
        <button
          key={k}
          role="radio"
          aria-checked={value === k}
          tabIndex={value === k ? 0 : -1}
          onClick={() => onChange(k)}
          className={clsx("rounded-md px-2.5 py-0.5 text-xs whitespace-nowrap transition-colors", value === k ? "bg-raised text-fg shadow-sm" : "text-muted hover:text-fg")}
        >
          {options[k]}
        </button>
      ))}
    </div>
  );
}

function Switch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <span className="relative inline-flex h-6 w-10 shrink-0 items-center">
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0"
      />
      <span aria-hidden="true" className="h-6 w-10 rounded-full border border-stroke bg-raised shadow-inner transition-colors duration-150 peer-checked:border-accent peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-card" />
      <span aria-hidden="true" className="pointer-events-none absolute top-1 left-1 size-4 rounded-full bg-on-accent shadow-sm transition-transform duration-150 peer-checked:translate-x-4" />
    </span>
  );
}

function Range({ value, min, max, step, onChange, format }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string }) {
  return (
    <span className="flex shrink-0 items-center gap-2">
      <input type="range" value={value} min={min} max={max} step={step} onChange={(e) => onChange(Number(e.target.value))} className="w-36 accent-accent" />
      <span className="w-10 text-right text-caption text-muted tabular-nums">{format(value)}</span>
    </span>
  );
}
