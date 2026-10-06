import { create } from "zustand";
import { api, type Transferred } from "./api";
import { reload, useListing } from "./listing";
import { basename, dirname } from "./path";
import { useStore } from "./store";
import { toast } from "./toast";

/**
 * Undo journal for file operations. Every op reduces to two reversible
 * primitives: exact moves (`relocate`) and trashing with the Trash location
 * remembered, so "undo create" trashes and "redo create" puts back.
 */
export type Step =
  | { t: "move"; pairs: [from: string, to: string][] }
  | { t: "trash"; pairs: [original: string, inTrash: string][] }
  | { t: "create"; paths: string[]; trashed?: string[] };

export interface Op {
  label: string;
  steps: Step[];
}

const LIMIT = 100;

export const useJournal = create<{ done: Op[]; undone: Op[] }>(() => ({ done: [], undone: [] }));

/** Records a completed op. A new op clears the redo stack. */
export function record(label: string, ...steps: Step[]) {
  const kept = steps.filter((s) => (s.t === "create" ? s.paths.length : s.pairs.length));
  if (!kept.length) return;
  useJournal.setState((j) => ({ done: [...j.done.slice(1 - LIMIT), { label, steps: kept }], undone: [] }));
}

/** Journals a copy (undo trashes the copies) or a move (undo moves them back). */
export function recordTransfer({ sources, created, replaced }: Transferred, moved: boolean) {
  const n = created.length;
  const what = n === 1 ? `“${basename(created[0]!)}”` : `${n} items`;
  // Replaced items were trashed first, so undo puts them back last.
  const trash: Step = { t: "trash", pairs: replaced.filter(([, t]) => t) };
  if (moved) record(`Move of ${what}`, trash, { t: "move", pairs: zip(sources, created).filter(([a, b]) => a !== b) });
  else record(`Copy of ${what}`, trash, { t: "create", paths: created });
}

const flip = (pairs: [string, string][]) => pairs.map(([a, b]) => [b, a] as [string, string]).reverse();
const zip = (a: string[], b: string[]) => a.map((x, i) => [x, b[i]!] as [string, string]);

/** Applies one step backwards (`undo`) or forwards; returns the paths it produced. */
async function apply(step: Step, undo: boolean): Promise<string[]> {
  switch (step.t) {
    case "move": {
      const pairs = undo ? flip(step.pairs) : step.pairs;
      await api.relocate(pairs);
      return pairs.map(([, to]) => to);
    }
    case "trash": {
      if (undo) {
        await api.relocate(flip(step.pairs));
        return step.pairs.map(([orig]) => orig);
      }
      const originals = step.pairs.map(([orig]) => orig);
      step.pairs = zip(originals, await api.trash(originals));
      return [];
    }
    case "create": {
      if (undo) {
        step.trashed = await api.trash(step.paths);
        return [];
      }
      await api.relocate(zip(step.trashed ?? [], step.paths));
      return step.paths;
    }
  }
}

export const canUndo = () => useJournal.getState().done.length > 0;
export const canRedo = () => useJournal.getState().undone.length > 0;

/** Undoes (or redoes) the latest op, then selects what it brought back. */
export async function step(undo: boolean) {
  const j = useJournal.getState();
  const op = (undo ? j.done : j.undone).at(-1);
  if (!op) return;
  // Pop first: a failed op is dropped rather than retried forever.
  useJournal.setState(undo ? { done: j.done.slice(0, -1) } : { undone: j.undone.slice(0, -1) });
  const steps = undo ? [...op.steps].reverse() : op.steps;
  const produced: string[] = [];
  try {
    for (const s of steps) produced.push(...(await apply(s, undo)));
  } catch (e) {
    toast(`Couldn't ${undo ? "undo" : "redo"} ${op.label}: ${String(e)}`, "error");
    return;
  }
  useJournal.setState((s) => (undo ? { undone: [...s.undone, op] } : { done: [...s.done, op] }));
  toast(`${undo ? "Undid" : "Redid"} ${op.label}`);
  await reload();
  const cwd = useListing.getState().path;
  const here = produced.filter((p) => dirname(p) === cwd);
  if (here.length) useStore.getState().select(here);
}
