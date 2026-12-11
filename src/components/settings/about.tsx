import { getVersion } from "@tauri-apps/api/app";
import { useEffect, useState } from "react";
import { openPrivacySettings } from "../../lib/api";
import { run } from "../../lib/commands";
import { useStore } from "../../lib/store";
import { attempt } from "../../lib/toast";
import { useFullDiskAccess } from "../Onboarding";
import { Button } from "../ui";
import { Group, Row, Switch, Title, useSettings } from "./ui";

/** The bundled app version; "unknown" if the running build isn't a packaged app. */
function useVersion() {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    void getVersion().then(setVersion, () => setVersion("unknown"));
  }, []);
  return version;
}

export function AboutPage() {
  const s = useSettings();
  const version = useVersion();
  const access = useFullDiskAccess();
  const [checking, setChecking] = useState(false);
  // The menu's own check: one implementation, same dialogs and toasts.
  const check = async () => {
    setChecking(true);
    try {
      await run("app.update");
    } finally {
      setChecking(false);
    }
  };
  return (
    <>
      <Title title="About & help" description="Version, updates, file access and the first-run guide." />
      <Group title="Updates" keys={["autoUpdate"]}>
        <Row label="Version" hint="Installed Ponder release.">
          <span className="font-mono text-xs text-muted tabular-nums">{version ?? "…"}</span>
        </Row>
        <Row label="Check for updates" hint="Downloads signed releases from GitHub and installs in place.">
          <Button disabled={checking} onClick={() => void check()}>{checking ? "Checking…" : "Check Now"}</Button>
        </Row>
        <Row label="Check automatically at launch" hint="Quiet unless a newer version exists." control>
          <Switch checked={s.autoUpdate} onChange={(autoUpdate) => s.set({ autoUpdate })} />
        </Row>
      </Group>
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
