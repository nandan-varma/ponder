import { create } from "zustand";
import { api, type Transferred } from "./api";
import { refocusList } from "./focus";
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
  | { t: "create"; paths: string[]; trashed?: [original: string, inTrash: string][] };

interface Op {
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
      const done = await api.relocate(pairs);
      if (done.error) throw new Error(done.error);
      return done.moved.map(([, to]) => to);
    }
    case "trash": {
      if (undo) {
        const done = await api.relocate(flip(step.pairs));
        if (done.error) throw new Error(done.error);
        return step.pairs.map(([orig]) => orig);
      }
      const out = await api.trash(step.pairs.map(([orig]) => orig));
      // Remember where each item that made it landed; a later failure leaves the rest for a retry.
      step.pairs = out.items;
      if (out.error) throw new Error(out.error);
      return [];
    }
    case "create": {
      if (undo) {
        const out = await api.trash(step.paths);
        step.trashed = out.items;
        if (out.error) throw new Error(out.error);
        return [];
      }
      const done = await api.relocate((step.trashed ?? []).map(([path, at]) => [at, path]));
      if (done.error) throw new Error(done.error);
      return step.paths;
    }
  }
}

export const canUndo = () => useJournal.getState().done.length > 0;
export const canRedo = () => useJournal.getState().undone.length > 0;

function units(s: Step): Step[] {
  if (s.t === "create") return s.paths.map((path) => ({ t: "create", paths: [path], trashed: s.trashed?.filter(([p]) => p === path) }));
  return s.pairs.map((pair) => ({ t: s.t, pairs: [pair] }));
}

let busy = false;

/**
 * Undoes (or redoes) the latest op, then selects what it brought back. Presses while
 * one runs are dropped: they would read the same op and replay it a second time.
 */
export async function step(undo: boolean) {
  if (busy) return;
  busy = true;
  try {
    await stepOnce(undo);
  } finally {
    busy = false;
  }
}

async function stepOnce(undo: boolean) {
  const j = useJournal.getState();
  const op = (undo ? j.done : j.undone).at(-1);
  if (!op) return;
  const all = op.steps.flatMap(units);
  const steps = undo ? [...all].reverse() : all;
  const produced: string[] = [];
  let completed = 0;
  let failure: unknown;
  for (const s of steps) {
    try {
      produced.push(...(await apply(s, undo)));
      completed++;
    } catch (e) {
      failure = e;
      break;
    }
  }
  const finished = undo ? steps.slice(0, completed).reverse() : steps.slice(0, completed);
  const remaining = undo ? steps.slice(completed).reverse() : steps.slice(completed);
  useJournal.setState((s) => undo ? {
    done: [...s.done.slice(0, -1), ...(remaining.length ? [{ label: op.label, steps: remaining }] : [])],
    undone: [...s.undone, ...(finished.length ? [{ label: op.label, steps: finished }] : [])],
  } : {
    undone: [...s.undone.slice(0, -1), ...(remaining.length ? [{ label: op.label, steps: remaining }] : [])],
    done: [...s.done, ...(finished.length ? [{ label: op.label, steps: finished }] : [])],
  });
  if (failure) {
    toast(`Couldn't ${undo ? "undo" : "redo"} ${op.label}: ${String(failure)}`, "error");
    await reload();
    refocusList();
    return;
  }
  toast(`${undo ? "Undid" : "Redid"} ${op.label}`);
  await reload();
  const cwd = useListing.getState().path;
  const here = produced.filter((p) => dirname(p) === cwd);
  if (here.length) useStore.getState().select(here);
  refocusList();
}
