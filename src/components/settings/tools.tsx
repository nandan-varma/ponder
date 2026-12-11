import clsx from "clsx";
import { DEFAULTS, field, AppField, Group, Range, Row, Title, useSettings } from "./ui";

const EDITORS = ["Visual Studio Code", "Cursor", "Zed", "Sublime Text"];
const TERMINALS = ["Terminal", "iTerm", "Ghostty", "Warp", "WezTerm"];

export function ToolsPage() {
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
          <input value={s.shell} spellCheck={false} aria-label="Built-in terminal shell" onChange={(e) => s.set({ shell: e.target.value })} className={clsx(field, "font-mono")} />
        </Row>
        <Row label="Built-in terminal font size" hint="The built-in terminal only." control>
          <Range value={s.terminalFontSize} def={DEFAULTS.terminalFontSize} min={9} max={20} step={1} onChange={(terminalFontSize) => s.set({ terminalFontSize })} format={(v) => `${v}px`} />
        </Row>
      </Group>
    </>
  );
}
