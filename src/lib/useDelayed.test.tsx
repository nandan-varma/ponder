import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDelayed } from "./useDelayed";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let latest = false;
function Probe({ active }: { active: boolean }) {
  latest = useDelayed(active, 100);
  return null;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("useDelayed", () => {
  it("shows after the delay and hides at once", () => {
    vi.useFakeTimers();
    act(() => root.render(<Probe active />));
    expect(latest).toBe(false);
    act(() => vi.advanceTimersByTime(99));
    expect(latest).toBe(false);
    act(() => vi.advanceTimersByTime(1));
    expect(latest).toBe(true);
    act(() => root.render(<Probe active={false} />));
    expect(latest).toBe(false);
  });
});
