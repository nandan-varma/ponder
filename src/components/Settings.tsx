import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import clsx from "clsx";
import { Download, Eye, FileCode, FileCog, FileText, Folder, House, Monitor, FolderOpen, LifeBuoy, PanelLeft, RotateCcw, Search, TerminalSquare } from "lucide-react";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { openPrivacySettings } from "../lib/api";
import { COLUMNS, COLUMN_IDS, toggleColumn } from "../lib/columns";
import type { SortKey } from "../lib/format";
import { basename, tildify } from "../lib/path";
import { settingsPath } from "../lib/settingsFile";
import { BLUR, FONT_SIZE, rowHeight, SETTINGS_KEYS, type Density, SURFACE_SAT, TINT, useStore, type SectionId } from "../lib/store";
import { revealLog } from "../lib/log";
import { attempt } from "../lib/toast";
import { useFullDiskAccess } from "./Onboarding";
import { SECTIONS } from "./Sidebar";
import { Button } from "./ui";

const EDITORS = ["Visual Studio Code", "Cursor", "Zed", "Sublime Text"];
const TERMINALS = ["Terminal", "iTerm", "Ghostty", "Warp", "WezTerm"];
const ACCENTS: [string, number][] = [["Blue", 211], ["Purple", 265], ["Pink", 330], ["Red", 4], ["Orange", 28], ["Green", 145], ["Teal", 180]];
/** Surface tones: [name, hue, saturation %]. */
const TONES: [string, number, number][] = [["Graphite", 240, 4], ["Slate", 215, 14], ["Ink", 230, 22], ["Moss", 140, 10], ["Sand", 35, 14], ["Plum", 300, 10]];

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
  // Rendered as a component: each page has its own hooks.
  const Body = PAGE[page];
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
        <ResetAll />
      </nav>
      <div key={page} className="min-h-0 flex-1 overflow-y-auto px-8 pb-10">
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
  // The text size being edited, before Apply.
  const [textSize, setTextSize] = useState(s.fontSize);
  return (
    <>
      <Title title="Appearance" description="How Ponder looks on your desktop." />
      <Sample fontSize={textSize} density={s.density} />
      <Group title="Theme" keys={["appearance", "surfaceHue", "surfaceSat", "accentHue"]}>
        <Row label="Mode">
          <Segmented label="Mode" value={s.appearance} options={{ system: "System", light: "Light", dark: "Dark" }} onChange={(appearance) => s.set({ appearance })} />
        </Row>
        <Row label="Surface tone" hint="The tint of the glass.">
          <Swatches label="Surface tone" options={TONES.map(([name, hue, sat]) => ({ name, color: `hsl(${hue} ${Math.max(sat * 2, 8)}% 45%)`, checked: s.surfaceHue === hue && s.surfaceSat === sat, pick: () => s.set({ surfaceHue: hue, surfaceSat: sat }) }))} />
        </Row>
        <Row label="Tone hue" control>
          <Range value={s.surfaceHue} def={DEFAULTS.surfaceHue} min={0} max={360} step={1} onChange={(surfaceHue) => s.set({ surfaceHue })} format={(v) => `${v}°`} />
        </Row>
        <Row label="Tone strength" control>
          <Range value={s.surfaceSat} def={DEFAULTS.surfaceSat} min={SURFACE_SAT.min} max={SURFACE_SAT.max} step={1} onChange={(surfaceSat) => s.set({ surfaceSat })} format={(v) => `${v}%`} />
        </Row>
        <Row label="Accent color">
          <Swatches label="Accent color" options={ACCENTS.map(([name, hue]) => ({ name, color: `hsl(${hue} 80% 55%)`, checked: s.accentHue === hue, pick: () => s.set({ accentHue: hue }) }))} />
        </Row>
        <Row label="Accent hue" control>
          <Range value={s.accentHue} def={DEFAULTS.accentHue} min={0} max={360} step={1} onChange={(accentHue) => s.set({ accentHue })} format={(v) => `${v}°`} />
        </Row>
      </Group>
      <Group title="Window" keys={["blur", "tint"]}>
        <Row label="Glass blur" control>
          <Range value={s.blur} def={DEFAULTS.blur} min={BLUR.min} max={BLUR.max} step={1} onChange={(blur) => s.set({ blur })} format={String} />
        </Row>
        <Row label="Tint" hint="How opaque surfaces are over the blur." control>
          <Range value={s.tint} def={DEFAULTS.tint} min={TINT.min} max={TINT.max} step={0.05} onChange={(tint) => s.set({ tint })} format={(v) => `${Math.round(v * 100)}%`} />
        </Row>
      </Group>
      <Group title="Text and spacing" keys={["fontSize", "density"]}>
        <Row label="Text size" hint="Relays out the whole window, so it applies on Apply.">
          <Stepper value={s.fontSize} min={FONT_SIZE.min} max={FONT_SIZE.max} step={0.25} unit="px" onApply={(fontSize) => s.set({ fontSize })} onDraft={setTextSize} />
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
      <Group title="Browsing" keys={["defaultView", "sort", "foldersFirst", "showHidden", "dateFormat", "gitBadges", "thumbnails", "previewOpen"]}>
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
      <Group title="List columns" keys={["columns", "columnWidths"]}>
        {COLUMN_IDS.map((id) => (
          <Row key={id} label={COLUMNS[id].label} control>
            <Switch checked={s.columns.includes(id)} onChange={() => s.set({ columns: toggleColumn(s.columns, id) })} />
          </Row>
        ))}
        <Note>Name is always shown. Drag column headers to reorder or resize them.</Note>
      </Group>
      <Group title="Actions" keys={["newTabFolder", "confirmTrash"]}>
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
      <Group title="Results" keys={["searchContents", "showHidden"]}>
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
      <Group title="Sections" keys={["hiddenSections"]}>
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
      <Group title="Editor" keys={["editor"]}>
        <Row label="Open in Editor" hint="⇧⌘O. Any app name works.">
          <AppField value={s.editor} presets={EDITORS} onChange={(editor) => s.set({ editor })} />
        </Row>
      </Group>
      <Group title="Terminal" keys={["terminalApp", "shell", "terminalFontSize"]}>
        <Row label="Open in Terminal" hint="⌥⌘T opens the current folder here.">
          <AppField value={s.terminalApp} presets={TERMINALS} onChange={(terminalApp) => s.set({ terminalApp })} />
        </Row>
        <Row label="Built-in terminal shell" hint="Absolute path to an installed shell.">
          <input value={s.shell} spellCheck={false} onChange={(e) => s.set({ shell: e.target.value })} className={clsx(field, "font-mono")} />
        </Row>
        <Row label="Built-in terminal font size" control>
          <Range value={s.terminalFontSize} def={DEFAULTS.terminalFontSize} min={9} max={20} step={1} onChange={(terminalFontSize) => s.set({ terminalFontSize })} format={(v) => `${v}px`} />
        </Row>
      </Group>
    </>
  );
}

function Advanced() {
  const home = useStore((s) => s.home);
  const editor = useStore((s) => s.editor);
  const file = settingsPath(home);
  const changed = useChanged(SETTINGS_KEYS);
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
        <Row label="Log file" hint="Errors and crashes from this and earlier runs.">
          <Button onClick={() => void attempt(revealLog)}>Reveal</Button>
        </Row>
        <Row label="Reset all settings" hint="Tabs, pins and history stay.">
          <Button disabled={!changed} onClick={() => resetKeys(SETTINGS_KEYS)}>Reset</Button>
        </Row>
      </Group>
    </>
  );
}

function Help() {
  const access = useFullDiskAccess();
  return (
    <>
      <Title title="Access & help" description="macOS file access and the first-run guide." />
      <Group title="File access">
        <Row label="Full Disk Access" hint={access === null ? "Checking…" : access ? "On. Ponder can open every folder without asking." : "Off. macOS will ask before Ponder opens protected folders."}>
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

const SAMPLE_PLACES = [["Home", House], ["Desktop", Monitor], ["Downloads", Download]] as const;
const SAMPLE_FILES: [name: string, icon: typeof Folder, meta: string, git?: [string, string]][] = [
  ["src", Folder, "—"],
  ["README.md", FileText, "4 KB", ["M", "text-git-m"]],
  ["package.json", FileCode, "2 KB"],
  ["notes.txt", FileText, "1 KB", ["A", "text-git-a"]],
];

/**
 * A miniature window in the live theme, tone, tint and density, at the text
 * size being edited, so a change can be judged before it's applied. Sizes are
 * computed here: the type tokens follow the applied size, not the draft.
 */
function Sample({ fontSize, density }: { fontSize: number; density: Density }) {
  const px = (n: number) => `${(n * fontSize) / 13}px`;
  const row = rowHeight(density, fontSize);
  return (
    <div aria-hidden className="sticky top-0 z-10 -mx-2 px-2 pt-5 pb-1 backdrop-blur-xl">
      <div className="flex overflow-hidden rounded-xl border border-stroke shadow-[inset_0_1px_0_var(--glass-edge)]">
        <div className="flex w-36 shrink-0 flex-col gap-0.5 p-2" style={{ fontSize: px(13) }}>
          {SAMPLE_PLACES.map(([name, Icon], i) => (
            <div key={name} className={clsx("flex items-center gap-2 rounded-lg border px-2", i === 0 ? "glass-sidebar-active" : "border-transparent text-muted")} style={{ height: row + 4 }}>
              <Icon size={14} className="shrink-0" /> <span className="truncate">{name}</span>
            </div>
          ))}
        </div>
        <div className="my-1.5 mr-1.5 min-w-0 flex-1 overflow-hidden rounded-lg border border-stroke bg-hover/40 pb-1">
          <div className="flex items-center justify-between glass-divider-bottom px-3 py-1.5 text-muted" style={{ fontSize: px(11) }}>
            <span>Name</span>
            <span>Size</span>
          </div>
          {SAMPLE_FILES.map(([name, Icon, meta, git], i) => (
            <div key={name} className={clsx("mx-1 flex items-center gap-2 rounded-md border px-2", i === 2 ? "glass-file-selected" : "border-transparent")} style={{ height: row, fontSize: px(13) }}>
              <Icon size={15} className={clsx("shrink-0", i === 0 ? "text-accent" : "text-muted")} />
              <span className="min-w-0 flex-1 truncate">{name}</span>
              {git && <span className={clsx("font-mono font-semibold", git[1])} style={{ fontSize: px(10) }}>{git[0]}</span>}
              <span className="w-10 text-right text-muted tabular-nums" style={{ fontSize: px(12) }}>{meta}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Title({ title, description }: { title: string; description: string }) {
  return (
    <header className="pt-7 pb-1">
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="mt-1 text-body text-muted">{description}</p>
    </header>
  );
}

type Key = keyof ReturnType<typeof useStore.getState>;
const DEFAULTS = useStore.getInitialState();
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Whether any of `keys` differs from its default. */
const useChanged = (keys: readonly Key[]) => useStore((s) => keys.some((k) => !same(s[k], DEFAULTS[k])));
const resetKeys = (keys: readonly Key[]) => useStore.getState().set(Object.fromEntries(keys.map((k) => [k, DEFAULTS[k]])));

/** A titled card. With `keys`, a Reset appears once any of them is changed. */
function Group({ title, keys = [], action, children }: { title: string; keys?: Key[]; action?: React.ReactNode; children: React.ReactNode }) {
  const changed = useChanged(keys);
  action ??= changed && <Reset onClick={() => resetKeys(keys)} />;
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
  // "Other…" stays open while typing; a reset to a preset closes it.
  const [other, setOther] = useState(false);
  const custom = other || !presets.includes(value);
  return (
    <div className="flex gap-1.5">
      {custom && <input value={value} autoFocus placeholder="App name" spellCheck={false} onChange={(e) => onChange(e.target.value)} className={clsx(field, "w-36")} />}
      <Select
        value={custom ? "" : value}
        onChange={(v) => {
          setOther(v === "");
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

function Swatches({ label, options }: { label: string; options: { name: string; color: string; checked: boolean; pick: () => void }[] }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1.5">
      {options.map(({ name, color, checked, pick }) => (
        <button
          key={name}
          role="radio"
          aria-checked={checked}
          aria-label={name}
          title={name}
          onClick={pick}
          style={{ background: color }}
          className={clsx("size-5 rounded-full ring-offset-2 ring-offset-card", checked && "ring-2 ring-fg/60")}
        />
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

/** − value + with an Apply button: the edit is staged, so the layout only changes when asked. */
function Stepper({ value, min, max, step: by, unit, onApply, onDraft }: { value: number; min: number; max: number; step: number; unit: string; onApply: (v: number) => void; onDraft?: (v: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  // An outside change (reset, settings file) replaces the draft.
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(String(value));
  }
  const parsed = Number(draft);
  const valid = draft.trim() !== "" && Number.isInteger(parsed / by) && parsed >= min && parsed <= max;
  const pending = valid && parsed !== value;
  const shown = valid ? parsed : value;
  useEffect(() => onDraft?.(shown), [onDraft, shown]);
  const step = (d: number) => setDraft(String(Math.min(max, Math.max(min, (valid ? parsed : value) + d * by))));
  const apply = () => valid && onApply(parsed);
  const btn = "flex size-7 items-center justify-center rounded-md border border-stroke bg-hover text-body hover:bg-raised disabled:opacity-40";
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <button type="button" aria-label="Smaller" className={btn} disabled={valid && parsed <= min} onClick={() => step(-1)}>−</button>
      <span className="relative">
        <input
          value={draft}
          inputMode="decimal"
          aria-label={`Size, ${min} to ${max} ${unit} in steps of ${by}`}
          aria-invalid={!valid}
          onChange={(e) => setDraft(e.target.value.replace(/[^0-9.]/g, ""))}
          onKeyDown={(e) => {
            if (e.key === "Enter") apply();
            else if (e.key === "Escape") setDraft(String(value));
            else if (e.key === "ArrowUp" || e.key === "ArrowDown") (e.preventDefault(), step(e.key === "ArrowUp" ? 1 : -1));
            else return;
            e.stopPropagation();
          }}
          className={clsx("h-7 w-16 rounded-md border border-stroke bg-hover pr-6 pl-2 text-right text-xs text-fg tabular-nums outline-none focus-visible:border-accent/70", !valid && "border-danger text-danger")}
        />
        <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-2xs text-muted">{unit}</span>
      </span>
      <button type="button" aria-label="Larger" className={btn} disabled={valid && parsed >= max} onClick={() => step(1)}>+</button>
      <Button primary={pending} disabled={!pending} onClick={apply}>Apply</Button>
    </span>
  );
}

/** A slider; double-click resets it to `def`. */
function Range({ value, def, min, max, step, onChange, format }: { value: number; def: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string }) {
  return (
    <span className="flex shrink-0 items-center gap-2">
      <input type="range" value={value} min={min} max={max} step={step} title={`Double-click to reset to ${format(def)}`}
        onChange={(e) => onChange(Number(e.target.value))} onDoubleClick={() => onChange(def)} className="w-36 accent-accent" />
      <span className="w-10 text-right text-caption text-muted tabular-nums">{format(value)}</span>
    </span>
  );
}
