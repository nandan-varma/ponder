/** Pure formatting helpers for the preview pane. */

/** Re-indents complete JSON that isn't already multi-line; anything else is returned unchanged. */
export function prettyJson(text: string): string {
  if (text.length > 1_000_000 || text.trimEnd().includes("\n")) return text;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** Parses CSV/TSV (RFC 4180 quoting) into at most `maxRows` rows; papaparse loads on first use. */
export async function parseDelimited(text: string, sep: string, maxRows: number): Promise<string[][]> {
  const Papa = (await import("papaparse")).default;
  return Papa.parse<string[]>(text, { delimiter: sep, preview: maxRows, skipEmptyLines: true }).data;
}

/** Classic `xxd`-style rows: offset, 16 hex bytes, printable ASCII. */
export function hexRows(bytes: ArrayLike<number>): { offset: string; hex: string; ascii: string }[] {
  const out = [];
  for (let o = 0; o < bytes.length; o += 16) {
    const chunk = Array.from({ length: Math.min(16, bytes.length - o) }, (_, i) => bytes[o + i]!);
    const hex = chunk.map((b) => b.toString(16).padStart(2, "0"));
    out.push({
      offset: o.toString(16).padStart(8, "0"),
      hex: [hex.slice(0, 8).join(" "), hex.slice(8).join(" ")].join("  ").trimEnd(),
      ascii: chunk.map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : ".")).join(""),
    });
  }
  return out;
}
