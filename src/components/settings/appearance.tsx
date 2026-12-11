import clsx from "clsx";
import { Download, FileCode, FileText, Folder, House, Monitor } from "lucide-react";
import { useState } from "react";
import { BLUR, FONT_SIZE, rowHeight, SURFACE_SAT, TINT, type Density } from "../../lib/store";
import { DEFAULTS, Group, Range, Row, Segmented, Stepper, Swatches, Title, useSettings } from "./ui";

const ACCENTS: [string, number][] = [["Blue", 211], ["Purple", 265], ["Pink", 330], ["Red", 4], ["Orange", 28], ["Green", 145], ["Teal", 180]];
/** Surface tones: [name, hue, saturation %]. */
const TONES: [string, number, number][] = [["Graphite", 240, 4], ["Slate", 215, 14], ["Ink", 230, 22], ["Moss", 140, 10], ["Sand", 35, 14], ["Plum", 300, 10]];

const SAMPLE_PLACES = [["Home", House], ["Desktop", Monitor], ["Downloads", Download]] as const;
const SAMPLE_FILES: [name: string, icon: typeof Folder, meta: string, git?: [string, string]][] = [
  ["src", Folder, "—"],
  ["README.md", FileText, "4 KB", ["M", "text-git-m"]],
  ["package.json", FileCode, "2 KB"],
  ["notes.txt", FileText, "1 KB", ["A", "text-git-a"]],
];

export function AppearancePage() {
  const s = useSettings();
  // The text size being edited, before Apply.
  const [textSize, setTextSize] = useState(s.fontSize);
  return (
    <>
      <Title title="Appearance" description="How Ponder looks on your desktop." />
      <Sample fontSize={textSize} density={s.density} />
      <Group title="Theme" keys={["appearance", "surfaceHue", "surfaceSat", "accentHue"]}>
        <Row label="Mode" hint="Follows macOS unless you pick one.">
          <Segmented label="Mode" value={s.appearance} options={{ system: "System", light: "Light", dark: "Dark" }} onChange={(appearance) => s.set({ appearance })} />
        </Row>
        <Row label="Surface tone" hint="The tint of the glass.">
          <Swatches label="Surface tone" options={TONES.map(([name, hue, sat]) => ({ name, color: `hsl(${hue} ${Math.max(sat * 2, 8)}% 45%)`, checked: s.surfaceHue === hue && s.surfaceSat === sat, pick: () => s.set({ surfaceHue: hue, surfaceSat: sat }) }))} />
        </Row>
        <Row label="Tone hue" hint="Any hue; the presets above are shortcuts." control>
          <Range value={s.surfaceHue} def={DEFAULTS.surfaceHue} min={0} max={360} step={1} onChange={(surfaceHue) => s.set({ surfaceHue })} format={(v) => `${v}°`} />
        </Row>
        <Row label="Tone strength" hint="How coloured the neutral surfaces are." control>
          <Range value={s.surfaceSat} def={DEFAULTS.surfaceSat} min={SURFACE_SAT.min} max={SURFACE_SAT.max} step={1} onChange={(surfaceSat) => s.set({ surfaceSat })} format={(v) => `${v}%`} />
        </Row>
        <Row label="Accent color" hint="Selections, highlights and the focus ring.">
          <Swatches label="Accent color" options={ACCENTS.map(([name, hue]) => ({ name, color: `hsl(${hue} 80% 55%)`, checked: s.accentHue === hue, pick: () => s.set({ accentHue: hue }) }))} />
        </Row>
        <Row label="Accent hue" hint="Any hue; the swatches above are shortcuts." control>
          <Range value={s.accentHue} def={DEFAULTS.accentHue} min={0} max={360} step={1} onChange={(accentHue) => s.set({ accentHue })} format={(v) => `${v}°`} />
        </Row>
      </Group>
      <Group title="Window" keys={["blur", "tint"]}>
        <Row label="Glass blur" hint="How much the desktop shows through." control>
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
        <Row label="Density" hint="Row height in lists and icons.">
          <Segmented label="Density" value={s.density} options={{ compact: "Compact", comfortable: "Comfortable" }} onChange={(density) => s.set({ density })} />
        </Row>
      </Group>
    </>
  );
}

/**
 * A miniature window in the live theme, tone, tint and density, at the text
 * size being edited, so a change can be judged before it's applied. Sizes are
 * computed here: the type tokens follow the applied size, not the draft.
 */
function Sample({ fontSize, density }: { fontSize: number; density: Density }) {
  const px = (n: number) => `${(n * fontSize) / 13}px`;
  const row = rowHeight(density, fontSize);
  return (
    <div aria-hidden className="sticky top-0 z-10 -mx-2 px-2 pt-5 pb-1">
      <div className="flex overflow-hidden rounded-xl border border-stroke inset-shadow-glint">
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
