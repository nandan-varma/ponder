import { describe, expect, it } from "vitest";
import { commands } from "./commands";

describe("commands", () => {
  it("never bind one shortcut twice", () => {
    const keys = commands.flatMap((c) => [c.shortcut, ...(c.alt ?? [])]).filter(Boolean);
    expect(keys.length).toBe(new Set(keys).size);
  });
});
