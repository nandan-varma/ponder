import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import { revealLog } from "../../lib/log";
import { tildify } from "../../lib/path";
import { settingsPath } from "../../lib/settingsFile";
import { SETTINGS_KEYS, useStore } from "../../lib/store";
import { attempt } from "../../lib/toast";
import { Button } from "../ui";
import { Group, resetKeys, Row, Title, useChanged } from "./ui";

export function AdvancedPage() {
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
