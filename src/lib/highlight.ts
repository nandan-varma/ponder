import { bundledLanguagesInfo } from "shiki/langs";
import type { HighlighterCore } from "shiki/core";

/** Every grammar shiki ships, by id and alias; each loads as its own lazy chunk. */
const LANGS = new Map(bundledLanguagesInfo.flatMap((l) => [l.id, ...(l.aliases ?? [])].map((k) => [k, l] as const)));

/** Extensions and file names shiki doesn't alias itself. */
const EXTRA: Record<string, string> = {
  h: "c", hpp: "cpp", htm: "html", svg: "xml", plist: "xml", patch: "diff", lock: "toml", env: "dotenv",
  gitignore: "ini", gitconfig: "ini", editorconfig: "ini", ".zshrc": "bash", ".bashrc": "bash",
};

/** Grammar id for an extension or file name (`Dockerfile`, `.env`), if shiki has one. */
export function langOf(extOrName: string): string | undefined {
  const key = extOrName.toLowerCase();
  return LANGS.get(EXTRA[key] ?? key)?.id;
}

export const langLabel = (lang: string) => LANGS.get(lang)?.name ?? lang;

let highlighter: Promise<HighlighterCore> | undefined;

/** Lazily loads shiki and only the grammar needed; `null` for unknown languages. */
export async function highlight(code: string, extOrName: string): Promise<string | null> {
  const lang = langOf(extOrName);
  if (!lang) return null;
  // The JS regex engine avoids shiki's 600 kB WASM.
  highlighter ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
      import("shiki/core"),
      import("shiki/engine/javascript"),
    ]);
    return createHighlighterCore({
      themes: [import("shiki/themes/github-light.mjs"), import("shiki/themes/github-dark.mjs")],
      langs: [],
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    });
  })();
  const h = await highlighter;
  if (!h.getLoadedLanguages().includes(lang)) await h.loadLanguage(LANGS.get(lang)!.import());
  const html = h.codeToHtml(code, { lang, themes: { light: "github-light", dark: "github-dark" }, defaultColor: "light" });
  // One block-level `.line` per source line (CSS numbers them), so drop the newlines between them.
  return html.replace(/\n(?=<span class="line")/g, "");
}
