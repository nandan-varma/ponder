import type { HighlighterCore } from "shiki/core";
import type { BundledLanguageInfo } from "shiki";

/** Extensions and file names shiki doesn't alias itself. */
const EXTRA: Record<string, string> = {
  h: "c", hpp: "cpp", htm: "html", svg: "xml", plist: "xml", patch: "diff", lock: "toml", env: "dotenv",
  gitignore: "ini", gitconfig: "ini", editorconfig: "ini", ".zshrc": "bash", ".bashrc": "bash",
};

let langs: Promise<Map<string, BundledLanguageInfo>> | undefined;

/**
 * Every grammar shiki ships, by id and alias. A preview needs it to name the language and
 * pick the chunk, but it's half a megabyte of metadata: it loads with the first text preview.
 */
function loadLangs() {
  return (langs ??= import("shiki/langs").then(({ bundledLanguagesInfo }) => {
    const map = new Map<string, BundledLanguageInfo>();
    for (const l of bundledLanguagesInfo) {
      map.set(l.id, l);
      for (const a of l.aliases ?? []) map.set(a, l);
    }
    return map;
  }));
}

/** Grammar id for an extension or file name (`Dockerfile`, `.env`), if shiki has one. */
export async function langOf(extOrName: string): Promise<string | undefined> {
  const key = extOrName.toLowerCase();
  return (await loadLangs()).get(EXTRA[key] ?? key)?.id;
}

export async function langLabel(lang: string): Promise<string> {
  return (await loadLangs()).get(lang)?.name ?? lang;
}

/** Both lookups the preview bar needs, resolved once per file. */
export async function codeInfo(extOrName: string): Promise<{ lang?: string; label: string }> {
  const lang = await langOf(extOrName);
  return { lang, label: lang ? await langLabel(lang) : "Plain text" };
}

let highlighter: Promise<HighlighterCore> | undefined;

/** Lazily loads shiki and only the grammar needed; `null` for unknown languages. */
export async function highlight(code: string, extOrName: string): Promise<string | null> {
  const key = extOrName.toLowerCase();
  const info = (await loadLangs()).get(EXTRA[key] ?? key);
  if (!info) return null;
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
  if (!h.getLoadedLanguages().includes(info.id)) await h.loadLanguage(info.import());
  const html = h.codeToHtml(code, { lang: info.id, themes: { light: "github-light", dark: "github-dark" }, defaultColor: "light" });
  // One block-level `.line` per source line (CSS numbers them), so drop the newlines between them.
  return html.replace(/\n(?=<span class="line")/g, "");
}
