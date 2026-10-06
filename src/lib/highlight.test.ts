import { describe, expect, it } from "vitest";
import { highlight, langOf } from "./highlight";

describe("highlight", () => {
  it("maps extensions and names to bundled grammars", () => {
    expect(langOf("ts")).toBe("typescript");
    expect(langOf("Dockerfile")).toBe("docker");
    expect(langOf("xyz")).toBeUndefined();
  });

  it("highlights with the JS regex engine and skips unknown languages", async () => {
    expect(await highlight("const a = 1;", "ts")).toContain("<span");
    expect(await highlight("x", "xyz")).toBeNull();
  });
});
