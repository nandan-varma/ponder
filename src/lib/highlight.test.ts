import { describe, expect, it } from "vitest";
import { highlight, langOf } from "./highlight";

describe("highlight", () => {
  it("maps extensions and names to bundled grammars", async () => {
    expect(await langOf("ts")).toBe("typescript");
    expect(await langOf("Dockerfile")).toBe("docker");
    expect(await langOf("xyz")).toBeUndefined();
  });

  it("highlights with the JS regex engine and skips unknown languages", async () => {
    expect(await highlight("const a = 1;", "ts")).toContain("<span");
    expect(await highlight("x", "xyz")).toBeNull();
  });
});

it("emits one block per line with no separating newlines", async () => {
  const html = (await highlight("a\nb", "ts"))!;
  expect(html.match(/class="line"/g)).toHaveLength(2);
  expect(html).not.toMatch(/\n<span class="line"/);
});
