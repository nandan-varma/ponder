import { afterEach, expect, test, vi } from "vitest";
import { coalescedStorage } from "./store";

afterEach(() => vi.useRealTimers());

test("coalesces bursts of writes into the last value", () => {
  vi.useFakeTimers();
  const setItem = vi.fn();
  const s = coalescedStorage<number>(() => ({ setItem, getItem: () => null, removeItem() {} }) as unknown as Storage);
  for (let i = 0; i < 5; i++) s.setItem("k", { state: i, version: 0 });
  expect(setItem).not.toHaveBeenCalled();
  vi.advanceTimersByTime(250);
  expect(setItem).toHaveBeenCalledOnce();
  expect(setItem).toHaveBeenCalledWith("k", JSON.stringify({ state: 4, version: 0 }));
});

test("flush writes immediately and only once", () => {
  vi.useFakeTimers();
  const setItem = vi.fn();
  const s = coalescedStorage<number>(() => ({ setItem, getItem: () => null, removeItem() {} }) as unknown as Storage);
  s.setItem("k", { state: 1, version: 0 });
  s.flush();
  vi.advanceTimersByTime(250);
  expect(setItem).toHaveBeenCalledOnce();
});
