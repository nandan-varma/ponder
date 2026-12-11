import { log } from "./log";
import { useListing } from "./listing";

/** Milliseconds since the page started loading; every startup mark is relative to it. */
export const sinceStart = () => Math.round(performance.now());

const marked = new Set<string>();

/** Logs a startup phase once: "startup: ready +42ms". */
export function markStartup(phase: string) {
  if (marked.has(phase)) return;
  marked.add(phase);
  log.info(`startup: ${phase} +${sinceStart()}ms`);
}

/** Logs when the first folder has been listed: the window is showing real content. */
export function watchFirstListing() {
  const loaded = () => !useListing.getState().loading && useListing.getState().path !== "";
  if (loaded()) return markStartup("first listing");
  const unsub = useListing.subscribe(() => {
    if (!loaded()) return;
    unsub();
    markStartup("first listing");
  });
}

const LONG_TASK_MS = 100;
const LONG_TASK_GAP_MS = 5_000;

/** Reports long main-thread stalls (in release builds too), at most one every few seconds. */
export function installLongTaskLogging() {
  if (typeof PerformanceObserver === "undefined" || !PerformanceObserver.supportedEntryTypes?.includes("longtask")) return;
  let last = -Infinity;
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (entry.duration < LONG_TASK_MS || entry.startTime - last < LONG_TASK_GAP_MS) continue;
      last = entry.startTime;
      log.warn(`long task ${Math.round(entry.duration)}ms at +${Math.round(entry.startTime)}ms`);
    }
  }).observe({ type: "longtask", buffered: true });
}
