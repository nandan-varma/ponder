import { create } from "zustand";
import type { Entry } from "./api";

export const useBatchRename = create<{ items: Entry[]; open: (items: Entry[]) => void; close: () => void }>((set) => ({
  items: [],
  open: (items) => set({ items }),
  close: () => set({ items: [] }),
}));

export interface RenamePlan { from: string; oldName: string; name: string; error?: string }

/** Preview names in listing order. Extensions stay untouched. */
export function planRenames(items: Entry[], all: Entry[], find: string, replace: string, number: boolean, start: number): RenamePlan[] {
  const occupied = new Set(all.filter((e) => !items.some((i) => i.path === e.path)).map((e) => e.name.toLocaleLowerCase()));
  const plans = items.map((item, index) => {
    const dot = item.targetKind === "dir" ? -1 : item.name.lastIndexOf(".");
    const stem = dot > 0 ? item.name.slice(0, dot) : item.name;
    const ext = dot > 0 ? item.name.slice(dot) : "";
    const changed = find ? stem.split(find).join(replace) : stem;
    const name = `${changed}${number ? ` ${start + index}` : ""}${ext}`;
    let error: string | undefined;
    if (!name || name === "." || name === ".." || name.includes("/")) error = "Invalid name";
    else if (name === item.name) error = "Unchanged";
    else if (occupied.has(name.toLocaleLowerCase()) || items.some((i) => i.path !== item.path && i.name.toLocaleLowerCase() === name.toLocaleLowerCase())) error = "Name already exists";
    return { from: item.path, oldName: item.name, name, error };
  });
  const counts = new Map<string, number>();
  for (const plan of plans) counts.set(plan.name.toLocaleLowerCase(), (counts.get(plan.name.toLocaleLowerCase()) ?? 0) + 1);
  for (const plan of plans) if ((counts.get(plan.name.toLocaleLowerCase()) ?? 0) > 1) plan.error = "Duplicate result";
  return plans;
}
