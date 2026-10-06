import type { BundledLanguage, HighlighterGeneric, BundledTheme } from "shiki";

const ALIASES: Record<string, string> = {
  mjs: "js", cjs: "js", mts: "ts", cts: "ts", zsh: "bash", sh: "bash", yml: "yaml", h: "c", hpp: "cpp",
  dockerfile: "docker", makefile: "make", gitignore: "ini", env: "dotenv", lock: "toml",
};

let highlighter: Promise<HighlighterGeneric<BundledLanguage, BundledTheme>> | undefined;

/** Lazily loads shiki and only the grammar needed; `null` for unknown languages. */
export async function highlight(code: string, extOrName: string): Promise<string | null> {
  const { createHighlighter, bundledLanguages } = await import("shiki");
  const key = extOrName.toLowerCase();
  const lang = (ALIASES[key] ?? key) as BundledLanguage;
  if (!(lang in bundledLanguages)) return null;
  highlighter ??= createHighlighter({ themes: ["github-light", "github-dark"], langs: [] });
  const h = await highlighter;
  if (!h.getLoadedLanguages().includes(lang)) await h.loadLanguage(lang);
  return h.codeToHtml(code, { lang, themes: { light: "github-light", dark: "github-dark" }, defaultColor: "light" });
}
