import clsx from "clsx";
import { Eye, FolderOpen, LifeBuoy, PanelLeft, RotateCcw, Settings2, TerminalSquare, X } from "lucide-react";
import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { COLUMNS, COLUMN_IDS, DEFAULT_COLUMNS, toggleColumn } from "../lib/columns";
import type { SortKey } from "../lib/format";
import { basename } from "../lib/path";
import { FONT_SIZE, PREVIEW_WIDTH, SIDEBAR_WIDTH, useStore, type SectionId } from "../lib/store";
import { SECTIONS } from "./Sidebar";
import { openPrivacySettings } from "../lib/api";
import { attempt } from "../lib/toast";
import { Button, IconButton } from "./ui";

const EDITORS = ["Visual Studio Code", "Cursor", "Zed"];

/** Full content page, selected from the app sidebar. */
export function Settings() {
  const close = () => useStore.getState().set({ settingsOpen: false });
  // Only the fields shown here: selection, listing and drag updates must not re-render the page.
  const s = useStore(useShallow(({ appearance, blur, tint, defaultView, showHidden, foldersFirst, previewOpen, previewWidth, sort, columns, editor, shell, terminalFontSize, sidebarWidth, hiddenSections, hiddenPlaces, density, fontSize, set }) => ({
    appearance, blur, tint, defaultView, showHidden, foldersFirst, previewOpen, previewWidth, sort, columns, editor, shell, terminalFontSize, sidebarWidth, hiddenSections, hiddenPlaces, density, fontSize, set,
  })));
  const [section, setSection] = useState<"appearance" | "files" | "sidebar" | "tools" | "access">("appearance");
  const custom = !EDITORS.includes(s.editor);
  const toggleIn = <T,>(list: T[], v: T, on: boolean) => (on ? list.filter((x) => x !== v) : [...list, v]);
  const navigation = [
    { id: "appearance", label: "Appearance", icon: Eye },
    { id: "files", label: "Files & views", icon: FolderOpen },
    { id: "sidebar", label: "Sidebar", icon: PanelLeft },
    { id: "tools", label: "Developer tools", icon: TerminalSquare },
    { id: "access", label: "Access & help", icon: LifeBuoy },
  ] as const;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-14 shrink-0 items-center glass-divider-bottom px-5">
        <Settings2 size={17} className="mr-2 text-muted" />
        <h2 className="flex-1 text-title font-semibold">Settings</h2>
        <IconButton label="Close settings" shortcut="esc" onClick={close}>
          <X size={14} />
        </IconButton>
      </header>
      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        <nav aria-label="Settings sections" className="flex shrink-0 gap-1 overflow-x-auto border-b border-stroke p-2 sm:w-48 sm:flex-col sm:border-b-0 sm:border-r sm:p-3">
          {navigation.map(({ id, label, icon: Icon }) => (
            <button key={id} autoFocus={id === "appearance"} onClick={() => setSection(id)} aria-current={section === id ? "page" : undefined}
              className={clsx("flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-left text-body transition-colors", section === id ? "glass-sidebar-active text-fg" : "text-muted hover:bg-hover hover:text-fg")}>
              <Icon size={15} />{label}
            </button>
          ))}
        </nav>
        <main key={section} className="min-h-0 flex-1 overflow-y-auto px-5 pb-8 sm:px-8">
        {section === "appearance" && <>
        <PageTitle title="Appearance" description="Choose how Ponder looks on your desktop." />
        <Group title="Window">
          <Row label="Theme" plain>
            <Segmented label="Theme" value={s.appearance} options={{ system: "System", light: "Light", dark: "Dark" }} onChange={(appearance) => s.set({ appearance })} />
          </Row>
          <Row label="Glass blur">
            <Range value={s.blur} min={0} max={60} step={1} onChange={(blur) => s.set({ blur })} format={(v) => `${v}`} />
          </Row>
          <Row label="Density" plain>
            <Segmented label="Density" value={s.density} options={{ compact: "Compact", comfortable: "Comfortable" }} onChange={(density) => s.set({ density })} />
          </Row>
          <Row label="Text size">
            <Range value={s.fontSize} min={FONT_SIZE.min} max={FONT_SIZE.max} step={1} onChange={(fontSize) => s.set({ fontSize })} format={(v) => `${v}px`} />
          </Row>
          <Row label="Tint opacity">
            <Range value={s.tint} min={0.5} max={1.15} step={0.05} onChange={(tint) => s.set({ tint })} format={(v) => `${Math.round(v * 100)}%`} />
          </Row>
        </Group>
        </>}

        {section === "files" && <>
        <PageTitle title="Files & views" description="Set the default layout and how folders are listed." />
        <Group title="Browsing">
          <Row label="Default view" plain>
            <Segmented label="Default view" value={s.defaultView} options={{ list: "List", grid: "Icons" }} onChange={(defaultView) => s.set({ defaultView, view: defaultView })} />
          </Row>
          <Row label="Show hidden files">
            <Switch checked={s.showHidden} onChange={(showHidden) => s.set({ showHidden })} />
          </Row>
          <Row label="Folders first">
            <Switch checked={s.foldersFirst} onChange={(foldersFirst) => s.set({ foldersFirst })} />
          </Row>
          <Row label="Show preview pane" hint="Shown when you launch Ponder.">
            <Switch checked={s.previewOpen} onChange={(previewOpen) => s.set({ previewOpen })} />
          </Row>
          <Row label="Preview pane width">
            <Range value={s.previewWidth} min={PREVIEW_WIDTH.min} max={PREVIEW_WIDTH.max} step={10} onChange={(previewWidth) => s.set({ previewWidth })} format={(v) => `${v}px`} />
          </Row>
          <Row label="Sort by" hint="Applies to the current folder and future folders.">
            <select value={s.sort.key} onChange={(e) => s.set({ sort: { ...s.sort, key: e.target.value as SortKey } })} className={field}>
              <option value="name">Name</option><option value="modified">Date modified</option><option value="created">Date created</option>
              <option value="size">Size</option><option value="kind">Kind</option><option value="ext">Extension</option>
            </select>
          </Row>
          <Row label="Sort ascending">
            <Switch checked={s.sort.asc} onChange={(asc) => s.set({ sort: { ...s.sort, asc } })} />
          </Row>
        </Group>
        <Group title="List columns" action={<button onClick={() => s.set({ columns: DEFAULT_COLUMNS, columnWidths: {} })} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-accent hover:bg-hover"><RotateCcw size={12} /> Reset</button>}>
          <p className="px-4 py-2 text-xs text-muted">Name is always shown. Drag column headers in the list to reorder or resize them.</p>
          {COLUMN_IDS.map((id) => <Row key={id} label={COLUMNS[id].label}>
            <Switch checked={s.columns.includes(id)} onChange={() => s.set({ columns: toggleColumn(s.columns, id) })} />
          </Row>)}
        </Group>
        </>}

        {section === "tools" && <>
        <PageTitle title="Developer tools" description="Choose the apps used when opening files and terminals." />
        <Group title="Editor">
          <Row label="Editor">
            <select
              value={custom ? "" : s.editor}
              onChange={(e) => s.set({ editor: e.target.value })}
              className={field}
            >
              <option value="Visual Studio Code">VS Code</option>
              <option value="Cursor">Cursor</option>
              <option value="Zed">Zed</option>
              <option value="">Custom…</option>
            </select>
          </Row>
          {custom && (
            <Row label="Editor app name">
              <input value={s.editor} placeholder="e.g. Sublime Text" onChange={(e) => s.set({ editor: e.target.value })} className={field} />
            </Row>
          )}
        </Group>
        <Group title="Terminal">
          <Row label="Shell" hint="Use an absolute path to an installed shell.">
            <input value={s.shell} spellCheck={false} onChange={(e) => s.set({ shell: e.target.value })} className={clsx(field, "font-mono")} />
          </Row>
          <Row label="Terminal font size">
            <Range value={s.terminalFontSize} min={9} max={20} step={1} onChange={(terminalFontSize) => s.set({ terminalFontSize })} format={(v) => `${v}px`} />
          </Row>
        </Group>
        </>}

        {section === "sidebar" && <>
        <PageTitle title="Sidebar" description="Control what appears beside your files." />
        <Group title="Layout">
          <Row label="Sidebar width">
            <Range value={s.sidebarWidth} min={SIDEBAR_WIDTH.min} max={SIDEBAR_WIDTH.max} step={10} onChange={(sidebarWidth) => s.set({ sidebarWidth })} format={(v) => `${v}px`} />
          </Row>
        </Group>
        <Group title="Sections">
          {(Object.keys(SECTIONS) as SectionId[]).map((id) => {
            const on = !s.hiddenSections.includes(id);
            return (
              <Row key={id} label={SECTIONS[id]}>
                <Switch checked={on} onChange={() => s.set({ hiddenSections: toggleIn(s.hiddenSections, id, !on) })} />
              </Row>
            );
          })}
        </Group>
        {s.hiddenPlaces.length > 0 && <Group title="Hidden places">
          {s.hiddenPlaces.map((p) => (
            <Row key={p} plain label={<span className="text-muted">Hidden: {basename(p) || p}</span>}>
              <Button onClick={() => s.set({ hiddenPlaces: s.hiddenPlaces.filter((x) => x !== p) })}>Show</Button>
            </Row>
          ))}
        </Group>}
        </>}
        {section === "access" && <>
        <PageTitle title="Access & help" description="Manage macOS file access and revisit the first-run guide." />
        <Group title="File access">
          <Row label="Full Disk Access" hint="Optional. macOS may ask for individual folders when you open them." plain>
            <Button onClick={() => void attempt(openPrivacySettings)}>Open System Settings</Button>
          </Row>
        </Group>
        <Group title="Getting started">
          <Row label="Introduction" hint="Show the walkthrough again." plain>
            <Button onClick={() => { close(); s.set({ onboardingComplete: false }); }}>Show guide</Button>
          </Row>
        </Group>
        </>}
        </main>
      </div>
    </div>
  );
}

const field = "h-7 w-44 rounded-md border border-stroke bg-hover px-2 text-xs text-fg outline-none focus-visible:border-accent/70";

function PageTitle({ title, description }: { title: string; description: string }) {
  return <div className="pb-2 pt-6"><h3 className="text-xl font-semibold">{title}</h3><p className="mt-1 text-body text-muted">{description}</p></div>;
}

function Group({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="pt-5">
      <div className="flex items-center justify-between pb-2"><h4 className="text-xs font-semibold text-muted">{title}</h4>{action}</div>
      <div className="divide-y divide-stroke rounded-xl border border-stroke bg-hover/30 shadow-[inset_0_1px_0_var(--glass-edge),0_8px_18px_-14px_var(--glass-shadow)]">{children}</div>
    </section>
  );
}

/** A <label> row focuses its control on click; button groups opt out with `plain`. */
function Row({ label, hint, plain, children }: { label: React.ReactNode; hint?: string; plain?: boolean; children: React.ReactNode }) {
  const Tag = plain ? "div" : "label";
  return (
    <Tag className="flex min-h-12 items-center gap-3 px-4 py-2 text-body">
      <span className="min-w-0 flex-1"><span className="block">{label}</span>{hint && <span className="block text-caption text-muted">{hint}</span>}</span>
      {children}
    </Tag>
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
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className="flex rounded-lg bg-hover p-0.5">
      {keys.map((k) => (
        <button
          key={k}
          role="radio"
          aria-checked={value === k}
          tabIndex={value === k ? 0 : -1}
          onClick={() => onChange(k)}
          className={clsx("rounded-md px-2.5 py-0.5 text-xs transition-colors", value === k ? "bg-raised text-fg shadow-sm" : "text-muted hover:text-fg")}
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
      <span aria-hidden="true" className="pointer-events-none absolute left-1 top-1 size-4 rounded-full bg-on-accent shadow-sm transition-transform duration-150 peer-checked:translate-x-4" />
    </span>
  );
}

function Range({ value, min, max, step, onChange, format }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string }) {
  return (
    <span className="flex items-center gap-2">
      <input type="range" value={value} min={min} max={max} step={step} onChange={(e) => onChange(Number(e.target.value))} className="w-28 accent-accent sm:w-36" />
      <span className="w-12 text-right text-caption text-muted tabular-nums">{format(value)}</span>
    </span>
  );
}
