import { getCurrentWindow } from "@tauri-apps/api/window";
import clsx from "clsx";
import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { api } from "../lib/api";
import { basename } from "../lib/path";
import { useStore, type SectionId } from "../lib/store";
import { SECTIONS } from "./Sidebar";

const EDITORS = ["Visual Studio Code", "Cursor", "Zed"];

/** Applies appearance settings to the window and CSS. */
export function useAppearance() {
  const appearance = useStore((s) => s.appearance);
  const blur = useStore((s) => s.blur);
  const tint = useStore((s) => s.tint);
  useEffect(() => void getCurrentWindow().setTheme(appearance === "system" ? null : appearance), [appearance]);
  useEffect(() => void api.setGlassBlur(blur).catch(() => {}), [blur]);
  useEffect(() => document.documentElement.style.setProperty("--tint", String(tint)), [tint]);
}

/**
 * In-app sheet rather than a second window: it shares the store directly and
 * a modal <dialog> gives focus trapping and esc-to-close for free.
 */
export function Settings() {
  const open = useStore((s) => s.settingsOpen);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) ref.current?.showModal();
    else ref.current?.close();
  }, [open]);
  const close = () => useStore.getState().set({ settingsOpen: false });

  return (
    <dialog
      ref={ref}
      onClose={close}
      onMouseDown={(e) => e.target === e.currentTarget && close()}
      aria-label="Settings"
      className="m-auto w-[460px] max-w-[calc(100vw-32px)] rounded-2xl border border-stroke bg-popover p-0 text-fg shadow-2xl backdrop:bg-black/20 open:[animation:fade_150ms_ease-out]"
    >
      {open && <Body close={close} />}
    </dialog>
  );
}

function Body({ close }: { close: () => void }) {
  const s = useStore();
  const custom = !EDITORS.includes(s.editor);
  const toggleIn = <T,>(list: T[], v: T, on: boolean) => (on ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <div className="flex max-h-[80vh] flex-col">
      <header className="flex h-11 shrink-0 items-center border-b border-stroke px-4">
        <h2 className="flex-1 text-[13px] font-semibold">Settings</h2>
        <button aria-label="Close" onClick={close} className="grid size-6 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg">
          <X size={13} />
        </button>
      </header>
      <div className="overflow-y-auto px-4 pb-4">
        <Group title="Appearance">
          <Row label="Theme" plain>
            <Segmented value={s.appearance} options={{ system: "System", light: "Light", dark: "Dark" }} onChange={(appearance) => s.set({ appearance })} />
          </Row>
          <Row label="Glass blur">
            <Range value={s.blur} min={0} max={60} step={1} onChange={(blur) => s.set({ blur })} format={(v) => `${v}`} />
          </Row>
          <Row label="Tint opacity">
            <Range value={s.tint} min={0.5} max={1.15} step={0.05} onChange={(tint) => s.set({ tint })} format={(v) => `${Math.round(v * 100)}%`} />
          </Row>
        </Group>

        <Group title="Files">
          <Row label="Default view" plain>
            <Segmented value={s.defaultView} options={{ list: "List", grid: "Icons" }} onChange={(defaultView) => s.set({ defaultView, view: defaultView })} />
          </Row>
          <Row label="Show hidden files">
            <Switch checked={s.showHidden} onChange={(showHidden) => s.set({ showHidden })} />
          </Row>
          <Row label="Folders first">
            <Switch checked={s.foldersFirst} onChange={(foldersFirst) => s.set({ foldersFirst })} />
          </Row>
        </Group>

        <Group title="Tools">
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
          <Row label="Terminal shell">
            <input value={s.shell} spellCheck={false} onChange={(e) => s.set({ shell: e.target.value })} className={clsx(field, "font-mono")} />
          </Row>
          <Row label="Terminal font size">
            <Range value={s.terminalFontSize} min={9} max={20} step={1} onChange={(terminalFontSize) => s.set({ terminalFontSize })} format={(v) => `${v}px`} />
          </Row>
        </Group>

        <Group title="Sidebar">
          {(Object.keys(SECTIONS) as SectionId[]).map((id) => {
            const on = !s.hiddenSections.includes(id);
            return (
              <Row key={id} label={SECTIONS[id]}>
                <Switch checked={on} onChange={() => s.set({ hiddenSections: toggleIn(s.hiddenSections, id, !on) })} />
              </Row>
            );
          })}
          {s.hiddenPlaces.map((p) => (
            <Row key={p} plain label={<span className="text-muted">Hidden: {basename(p) || p}</span>}>
              <button onClick={() => s.set({ hiddenPlaces: s.hiddenPlaces.filter((x) => x !== p) })} className="rounded-md px-2 py-0.5 text-[12px] text-accent hover:bg-hover">
                Show
              </button>
            </Row>
          ))}
        </Group>
      </div>
    </div>
  );
}

const field = "h-7 w-44 rounded-md border border-stroke bg-hover px-2 text-[12px] text-fg outline-none focus-visible:border-accent/70";

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="pt-4">
      <h3 className="pb-1.5 text-[11px] font-medium text-faint">{title}</h3>
      <div className="divide-y divide-stroke rounded-xl border border-stroke bg-hover/40">{children}</div>
    </section>
  );
}

/** A <label> row focuses its control on click; button groups opt out with `plain`. */
function Row({ label, plain, children }: { label: React.ReactNode; plain?: boolean; children: React.ReactNode }) {
  const Tag = plain ? "div" : "label";
  return (
    <Tag className="flex min-h-10 items-center gap-3 px-3 py-1.5 text-[13px]">
      <span className="flex-1">{label}</span>
      {children}
    </Tag>
  );
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: Record<T, string>; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" className="flex rounded-lg bg-hover p-0.5">
      {(Object.keys(options) as T[]).map((k) => (
        <button
          key={k}
          role="radio"
          aria-checked={value === k}
          onClick={() => onChange(k)}
          className={clsx("rounded-md px-2.5 py-0.5 text-[12px] transition-colors", value === k ? "bg-raised text-fg shadow-sm" : "text-muted hover:text-fg")}
        >
          {options[k]}
        </button>
      ))}
    </div>
  );
}

function Switch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <input
      type="checkbox"
      role="switch"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="relative h-[18px] w-8 cursor-pointer appearance-none rounded-full bg-raised transition-colors before:absolute before:top-0.5 before:left-0.5 before:size-3.5 before:rounded-full before:bg-white before:shadow before:transition-transform checked:bg-accent checked:before:translate-x-3.5"
    />
  );
}

function Range({ value, min, max, step, onChange, format }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string }) {
  return (
    <span className="flex items-center gap-2">
      <input type="range" value={value} min={min} max={max} step={step} onChange={(e) => onChange(Number(e.target.value))} className="w-32 accent-accent" />
      <span className="w-9 text-right text-[11px] text-muted tabular-nums">{format(value)}</span>
    </span>
  );
}
