import { create } from "zustand";
import { describe, log } from "./log";

export interface Toast {
  id: number;
  message: string;
  tone: "info" | "error";
}

let next = 0;

export const useToasts = create<{ toasts: Toast[] }>(() => ({ toasts: [] }));

export const dismiss = (id: number) => useToasts.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

/** Errors stay longer than notices; a repeat of the last toast replaces it instead of stacking. */
export function toast(message: string, tone: Toast["tone"] = "info") {
  const id = ++next;
  useToasts.setState((s) => ({ toasts: [...s.toasts.filter((t) => t.message !== message).slice(-2), { id, message, tone }] }));
  setTimeout(() => dismiss(id), tone === "error" ? 8000 : 3500);
}

/** Runs an async action, surfacing failures as an error toast. */
export async function attempt<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    log.error("action failed", e);
    toast(describe(e), "error");
  }
}
