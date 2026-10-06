import type { HighlighterCore, LanguageRegistration } from "shiki/core";

type Lang = { label: string; load: () => Promise<{ default: LanguageRegistration[] }> };

// Only these grammars are bundled (one lazy chunk each); the JS regex engine avoids shiki's 600 kB WASM.
const LANGS: Record<string, Lang> = {
  typescript: { label: "TypeScript", load: () => import("shiki/dist/langs/typescript.mjs") },
  tsx: { label: "TSX", load: () => import("shiki/dist/langs/tsx.mjs") },
  javascript: { label: "JavaScript", load: () => import("shiki/dist/langs/javascript.mjs") },
  jsx: { label: "JSX", load: () => import("shiki/dist/langs/jsx.mjs") },
  json: { label: "JSON", load: () => import("shiki/dist/langs/json.mjs") },
  jsonc: { label: "JSONC", load: () => import("shiki/dist/langs/jsonc.mjs") },
  html: { label: "HTML", load: () => import("shiki/dist/langs/html.mjs") },
  css: { label: "CSS", load: () => import("shiki/dist/langs/css.mjs") },
  scss: { label: "SCSS", load: () => import("shiki/dist/langs/scss.mjs") },
  markdown: { label: "Markdown", load: () => import("shiki/dist/langs/markdown.mjs") },
  yaml: { label: "YAML", load: () => import("shiki/dist/langs/yaml.mjs") },
  toml: { label: "TOML", load: () => import("shiki/dist/langs/toml.mjs") },
  xml: { label: "XML", load: () => import("shiki/dist/langs/xml.mjs") },
  rust: { label: "Rust", load: () => import("shiki/dist/langs/rust.mjs") },
  go: { label: "Go", load: () => import("shiki/dist/langs/go.mjs") },
  python: { label: "Python", load: () => import("shiki/dist/langs/python.mjs") },
  ruby: { label: "Ruby", load: () => import("shiki/dist/langs/ruby.mjs") },
  swift: { label: "Swift", load: () => import("shiki/dist/langs/swift.mjs") },
  kotlin: { label: "Kotlin", load: () => import("shiki/dist/langs/kotlin.mjs") },
  java: { label: "Java", load: () => import("shiki/dist/langs/java.mjs") },
  c: { label: "C", load: () => import("shiki/dist/langs/c.mjs") },
  cpp: { label: "C++", load: () => import("shiki/dist/langs/cpp.mjs") },
  csharp: { label: "C#", load: () => import("shiki/dist/langs/csharp.mjs") },
  php: { label: "PHP", load: () => import("shiki/dist/langs/php.mjs") },
  lua: { label: "Lua", load: () => import("shiki/dist/langs/lua.mjs") },
  bash: { label: "Shell", load: () => import("shiki/dist/langs/bash.mjs") },
  sql: { label: "SQL", load: () => import("shiki/dist/langs/sql.mjs") },
  graphql: { label: "GraphQL", load: () => import("shiki/dist/langs/graphql.mjs") },
  docker: { label: "Dockerfile", load: () => import("shiki/dist/langs/docker.mjs") },
  make: { label: "Makefile", load: () => import("shiki/dist/langs/make.mjs") },
  ini: { label: "INI", load: () => import("shiki/dist/langs/ini.mjs") },
  dotenv: { label: "dotenv", load: () => import("shiki/dist/langs/dotenv.mjs") },
  diff: { label: "Diff", load: () => import("shiki/dist/langs/diff.mjs") },
  vue: { label: "Vue", load: () => import("shiki/dist/langs/vue.mjs") },
  svelte: { label: "Svelte", load: () => import("shiki/dist/langs/svelte.mjs") },
  zig: { label: "Zig", load: () => import("shiki/dist/langs/zig.mjs") },
  nix: { label: "Nix", load: () => import("shiki/dist/langs/nix.mjs") },
};

const ALIASES: Record<string, string> = {
  ts: "typescript", mts: "typescript", cts: "typescript", js: "javascript", mjs: "javascript", cjs: "javascript",
  md: "markdown", mdx: "markdown", yml: "yaml", svg: "xml", plist: "xml", rs: "rust", py: "python", rb: "ruby",
  kt: "kotlin", kts: "kotlin", h: "c", hpp: "cpp", cc: "cpp", cxx: "cpp", cs: "csharp", sh: "bash", zsh: "bash",
  fish: "bash", gql: "graphql", dockerfile: "docker", makefile: "make", gitignore: "ini", gitconfig: "ini",
  editorconfig: "ini", env: "dotenv", lock: "toml", patch: "diff", htm: "html", json5: "jsonc", jsonl: "json",
  sass: "scss", ".zshrc": "bash", ".bashrc": "bash",
};

/** Grammar id for an extension or file name (`Dockerfile`, `.env`), if bundled. */
export function langOf(extOrName: string): string | undefined {
  const key = extOrName.toLowerCase();
  const id = ALIASES[key] ?? key;
  return id in LANGS ? id : undefined;
}

export const langLabel = (lang: string) => LANGS[lang]?.label ?? lang;

let highlighter: Promise<HighlighterCore> | undefined;

/** Lazily loads shiki and only the grammar needed; `null` for unknown languages. */
export async function highlight(code: string, extOrName: string): Promise<string | null> {
  const lang = langOf(extOrName);
  if (!lang) return null;
  highlighter ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
      import("shiki/core"),
      import("shiki/engine/javascript"),
    ]);
    return createHighlighterCore({
      themes: [import("shiki/dist/themes/github-light.mjs"), import("shiki/dist/themes/github-dark.mjs")],
      langs: [],
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    });
  })();
  const h = await highlighter;
  if (!h.getLoadedLanguages().includes(lang)) await h.loadLanguage(await LANGS[lang]!.load().then((m) => m.default));
  const html = h.codeToHtml(code, { lang, themes: { light: "github-light", dark: "github-dark" }, defaultColor: "light" });
  // One block-level `.line` per source line (CSS numbers them), so drop the newlines between them.
  return html.replace(/\n(?=<span class="line")/g, "");
}
