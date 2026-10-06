import { describe, expect, it } from "vitest";
import { gitTitle } from "./git";

describe("gitTitle", () => {
  it("describes changes and upstream", () => {
    expect(gitTitle({ dirty: 1, ahead: 2, behind: 0 }, "~/r")).toBe("Git repository at ~/r\n1 changed file\n2 ahead, 0 behind upstream");
    expect(gitTitle({ dirty: 0, ahead: null, behind: null }, "~/r")).toBe("Git repository at ~/r\nNo upstream branch");
  });
});
