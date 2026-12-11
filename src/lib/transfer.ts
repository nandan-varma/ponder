import { create } from "zustand";
import { api, type CopyProgress, type Resolve } from "./api";
import { ignore } from "./log";
import { attempt, toast } from "./toast";
import { recordTransfer } from "./undo";

export interface Conflict {
  /** Source path whose name is taken. */
  source: string;
  dest: string;
  /** Conflicts left including this one. */
  remaining: number;
  answer(choice: { resolve: Resolve; all: boolean } | null): void;
}

/** The name-conflict question on screen, if any. */
export const useConflict = create<Conflict | null>(() => null);

export interface ActiveCopy extends CopyProgress {
  id: string;
  cancelling: boolean;
}

export const useCopyProgress = create<ActiveCopy | null>(() => null);

export function cancelCopy() {
  const copy = useCopyProgress.getState();
  if (!copy || copy.cancelling) return;
  useCopyProgress.setState({ ...copy, cancelling: true });
  void api.cancelTransfer(copy.id).catch(ignore("cancel transfer"));
}

const ask = (source: string, dest: string, remaining: number) =>
  new Promise<{ resolve: Resolve; all: boolean } | null>((answer) =>
    useConflict.setState({ source, dest, remaining, answer: (c) => (useConflict.setState(null, true), answer(c)) }, true),
  );

/** Asks about each taken name; null when the user cancels. */
export async function resolveConflicts(taken: string[], dest: string, prompt = ask) {
  const resolutions: Record<string, Resolve> = {};
  for (let i = 0; i < taken.length; i++) {
    const choice = await prompt(taken[i]!, dest, taken.length - i);
    if (!choice) return null;
    if (choice.all) {
      for (const p of taken.slice(i)) resolutions[p] = choice.resolve;
      break;
    }
    resolutions[taken[i]!] = choice.resolve;
  }
  return resolutions;
}

/**
 * Copies or moves `sources` into `dest`, asking how to settle taken names,
 * and journals every completed item for undo, including on partial failure.
 */
export async function transfer(sources: string[], dest: string, move: boolean) {
  const taken = await attempt(() => api.conflicts(sources, dest));
  if (!taken) return;
  const resolutions = await resolveConflicts(taken, dest);
  if (!resolutions) return;
  const id = crypto.randomUUID();
  if (!move) useCopyProgress.setState({ id, copied: 0, total: 0, current: "", cancelling: false });
  const done = await attempt(() => api.transfer(sources, dest, move, resolutions, id, (progress) => {
    const current = useCopyProgress.getState();
    if (current?.id === id) useCopyProgress.setState({ ...current, ...progress });
  }));
  if (useCopyProgress.getState()?.id === id) useCopyProgress.setState(null, true);
  if (!done) return;
  if (done.created.length) recordTransfer(done, move);
  if (done.cancelled) {
    toast(`Copy stopped${done.created.length ? ` · ${done.created.length} item${done.created.length === 1 ? "" : "s"} completed` : ""}`);
  } else if (done.error) {
    toast(`Transfer stopped: ${done.error}`, "error");
  }
  return done;
}
