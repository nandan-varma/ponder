import { describe, expect, it } from "vitest";
import { hexRows, parseDelimited, prettyJson } from "./preview";

describe("preview helpers", () => {
  it("pretty-prints minified JSON only", () => {
    expect(prettyJson('{"a":[1]}')).toBe('{\n  "a": [\n    1\n  ]\n}');
    expect(prettyJson("{\n}")).toBe("{\n}");
    expect(prettyJson("{oops")).toBe("{oops");
  });

  it("parses quoted CSV and TSV", async () => {
    expect(await parseDelimited('a,"b,""c"""\r\n1,2\r\n', ",", 10)).toEqual([["a", 'b,"c"'], ["1", "2"]]);
    expect(await parseDelimited("x\ty\n1\t2", "\t", 1)).toEqual([["x", "y"]]);
    expect(await parseDelimited('"multi\nline",z', ",", 10)).toEqual([["multi\nline", "z"]]);
  });

  it("formats hex rows", () => {
    const [r] = hexRows([0x41, 0, 0xff]);
    expect(r).toEqual({ offset: "00000000", hex: "41 00 ff", ascii: "A.." });
    expect(hexRows(new Array(17).fill(0x61))[1]!.offset).toBe("00000010");
  });
});
