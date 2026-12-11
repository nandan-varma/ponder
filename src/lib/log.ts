import { appLogDir, join } from "@tauri-apps/api/path";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { debug, error, info, warn } from "@tauri-apps/plugin-log";

/** Writes to the app log (and the devtools console); never throws. */
const write = (sink: typeof error, consoleFn: (...a: unknown[]) => void) => (message: string, cause?: unknown) => {
  const text = cause === undefined ? message : `${message}: ${describe(cause)}`;
  consoleFn(text, ...(cause instanceof Error ? [cause] : []));
  try {
    void sink(text).catch(() => {});
  } catch {
    // Logging must never throw: the plugin is absent in tests and before the window is ready.
  }
};

export const log = {
  debug: write(debug, console.debug),
  info: write(info, console.info),
  warn: write(warn, console.warn),
  error: write(error, console.error),
};

/** A readable one-liner for anything thrown: command errors are strings, the rest are usually Errors. */
export const describe = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" ? e : JSON.stringify(e));

/** For best-effort calls: `.catch(ignore("set title"))` logs instead of swallowing. */
export const ignore = (what: string) => (e: unknown) => log.warn(what, e);

/** For a call that already logged its own failure (`api.ts` does): swallows it without a second line. */
export const quiet = () => {};

/** Shows the log file in Finder. The log plugin names it after the product. */
export async function revealLog() {
  await revealItemInDir(await join(await appLogDir(), "Ponder.log"));
}
