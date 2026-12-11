import clsx from "clsx";
import { RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { SETTINGS_KEYS, useStore } from "../../lib/store";
import { Button } from "../ui";

/** The settings a page shows, without re-rendering on selection, listing or drag updates. */
export const useSettings = () =>
  useStore(useShallow((s) => ({ ...Object.fromEntries(SETTINGS_KEYS.map((k) => [k, s[k]])), set: s.set }) as Pick<typeof s, (typeof SETTINGS_KEYS)[number] | "set">));

export type Key = keyof ReturnType<typeof useStore.getState>;
export const DEFAULTS = useStore.getInitialState();
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Whether any of `keys` differs from its default. */
export const useChanged = (keys: readonly Key[]) => useStore((s) => keys.some((k) => !same(s[k], DEFAULTS[k])));
export const resetKeys = (keys: readonly Key[]) => useStore.getState().set(Object.fromEntries(keys.map((k) => [k, DEFAULTS[k]])));

/** The shared input look. */
export const field = "h-7 w-48 rounded-md border border-stroke bg-hover px-2 text-xs text-fg outline-none focus-visible:border-focus/70";

export function Title({ title, description }: { title: string; description: string }) {
  return (
    <header className="pt-7 pb-1">
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="mt-1 text-body text-muted">{description}</p>
    </header>
  );
}

/** A titled card. With `keys`, a Reset appears once any of them is changed. */
export function Group({ title, keys = [], action, children }: { title: string; keys?: Key[]; action?: React.ReactNode; children: React.ReactNode }) {
  const changed = useChanged(keys);
  action ??= changed && <Reset onClick={() => resetKeys(keys)} />;
  return (
    <section className="pt-6">
      <div className="flex h-6 items-center justify-between pb-1.5">
        <h3 className="text-xs font-semibold text-muted">{title}</h3>
        {action}
      </div>
      <div className="divide-y divide-stroke rounded-xl border border-stroke bg-hover/30 inset-shadow-glint">{children}</div>
    </section>
  );
}

/** One setting. `control` rows are a <label>, so clicking the text toggles or focuses the control. */
export function Row({ label, hint, control, children }: { label: React.ReactNode; hint?: string; control?: boolean; children: React.ReactNode }) {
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

export function Note({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-2.5 text-caption text-muted">{children}</p>;
}

export function Reset({ label = "Reset", onClick }: { label?: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex items-center gap-1 rounded-md px-2 py-0.5 text-xs text-accent hover:bg-hover">
      <RotateCcw size={11} /> {label}
    </button>
  );
}

/** A preset app, or any other app name typed in. */
export function AppField({ value, presets, onChange }: { value: string; presets: string[]; onChange: (v: string) => void }) {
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

export function Select({ value, options, onChange, className }: { value: string; options: Record<string, string>; onChange: (v: string) => void; className?: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={clsx(field, className)}>
      {Object.entries(options).map(([k, label]) => (
        <option key={k} value={k}>{label}</option>
      ))}
    </select>
  );
}

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Record<T, string>; onChange: (v: T) => void }) {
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
          className={clsx("rounded-md px-2.5 py-0.5 text-xs whitespace-nowrap transition-colors", value === k ? "bg-raised text-fg shadow-raised" : "text-muted hover:text-fg")}
        >
          {options[k]}
        </button>
      ))}
    </div>
  );
}

export function Swatches({ label, options }: { label: string; options: { name: string; color: string; checked: boolean; pick: () => void }[] }) {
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

export function Switch({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <span className="relative inline-flex h-6 w-10 shrink-0 items-center">
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="peer absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0"
      />
      <span aria-hidden="true" className="h-6 w-10 rounded-full border border-stroke bg-hover transition-colors duration-150 peer-checked:border-accent peer-checked:bg-accent-fill peer-focus-visible:ring-2 peer-focus-visible:ring-focus peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-card" />
      <span aria-hidden="true" className="pointer-events-none absolute top-1 left-1 size-4 rounded-full bg-on-accent shadow-raised transition-transform duration-150 peer-checked:translate-x-4" />
    </span>
  );
}

/** − value + with an Apply button: the edit is staged, so the layout only changes when asked. */
export function Stepper({ value, min, max, step: by, unit, onApply, onDraft }: { value: number; min: number; max: number; step: number; unit: string; onApply: (v: number) => void; onDraft?: (v: number) => void }) {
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
          className={clsx("h-7 w-16 rounded-md border border-stroke bg-hover pr-6 pl-2 text-right text-xs text-fg tabular-nums outline-none focus-visible:border-focus/70", !valid && "border-danger text-danger")}
        />
        <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-2xs text-muted">{unit}</span>
      </span>
      <button type="button" aria-label="Larger" className={btn} disabled={valid && parsed >= max} onClick={() => step(1)}>+</button>
      <Button primary={pending} disabled={!pending} onClick={apply}>Apply</Button>
    </span>
  );
}

/** A slider; double-click resets it to `def`. */
export function Range({ value, def, min, max, step, onChange, format }: { value: number; def: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string }) {
  return (
    <span className="flex shrink-0 items-center gap-2">
      <input type="range" value={value} min={min} max={max} step={step} title={`Double-click to reset to ${format(def)}`}
        onChange={(e) => onChange(Number(e.target.value))} onDoubleClick={() => onChange(def)} className="w-36 accent-accent" />
      <span className="w-10 text-right text-caption text-muted tabular-nums">{format(value)}</span>
    </span>
  );
}
