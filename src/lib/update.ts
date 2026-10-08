import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import { api } from "./api";
import { describe, log } from "./log";
import { toast } from "./toast";

let checking = false;

/**
 * Looks for a newer signed release on GitHub and offers to install it. The launch check
 * (`manual` false) stays quiet unless there is an update; the menu command reports every outcome.
 */
export async function checkForUpdates(manual: boolean) {
  if (checking) return;
  checking = true;
  try {
    const update = await check();
    if (!update) {
      if (manual) toast("Ponder is up to date");
      return;
    }
    const notes = update.body?.trim();
    const ok = await api.confirm(
      `Ponder ${update.version} is available`,
      `You have ${update.currentVersion}.${notes ? `\n\n${notes}` : ""}`,
      "Install and Relaunch",
      false,
    );
    if (!ok) return;
    toast(`Downloading Ponder ${update.version}…`);
    await update.downloadAndInstall();
    await relaunch();
  } catch (e) {
    log.warn("update check", e);
    if (!manual) return;
    // A 404 on latest.json (no release published with updater artifacts yet) surfaces as this.
    if (describe(e).includes("valid release JSON")) toast("No update information published yet");
    else toast(`Couldn’t check for updates: ${describe(e)}`, "error");
  } finally {
    checking = false;
  }
}
