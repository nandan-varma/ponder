import { create } from "zustand";
import { api, type Resolve } from "./api";
import { attempt } from "./toast";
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
 * and journals the result for undo. Resolves to the created paths.
 */
export async function transfer(sources: string[], dest: string, move: boolean) {
  const taken = await attempt(() => api.conflicts(sources, dest));
  if (!taken) return;
  const resolutions = await resolveConflicts(taken, dest);
  if (!resolutions) return;
  const done = await attempt(() => api.transfer(sources, dest, move, resolutions));
  if (!done) return;
  recordTransfer(done, move);
  return done.created;
}
