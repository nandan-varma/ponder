export const basename = (p: string) => (p === "/" ? "/" : (p.split("/").filter(Boolean).pop() ?? p));

export const dirname = (p: string) => {
  const i = p.replace(/\/+$/, "").lastIndexOf("/");
  return i <= 0 ? "/" : p.slice(0, i);
};

export const join = (dir: string, name: string) => (dir.endsWith("/") ? dir + name : `${dir}/${name}`);

/** The user's Trash: a plain folder of the home directory, listed and emptied like any other. */
export const trashDir = (home: string) => join(home, ".Trash");

/** Ancestors from root to `p` inclusive: `/a/b` → `["/", "/a", "/a/b"]`. */
export const ancestors = (p: string) => {
  const parts = p.split("/").filter(Boolean);
  return ["/", ...parts.map((_, i) => "/" + parts.slice(0, i + 1).join("/"))];
};

export const extname = (name: string) => {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(i + 1).toLowerCase() : "";
};

/** Replaces the home prefix with `~` for display. */
export const tildify = (p: string, home: string) =>
  home && (p === home || p.startsWith(home + "/")) ? "~" + p.slice(home.length) : p;

/** Expands a leading `~` and drops trailing slashes from a typed path. */
export const untildify = (p: string, home: string) => p.trim().replace(/^~(?=\/|$)/, home).replace(/(.)\/+$/, "$1");

/**
 * Shell-style completion of a typed path's last segment against the folder
 * names in its parent: extends to the longest common prefix, and a unique
 * match gets a trailing `/`. Returns the input unchanged when nothing matches.
 */
export function completePath(typed: string, names: string[]): { value: string; matches: string[] } {
  const cut = typed.lastIndexOf("/") + 1;
  const stem = typed.slice(cut);
  // Case-insensitive like the macOS filesystem; dotfiles only when asked for.
  const matches = names.filter((n) => n.toLowerCase().startsWith(stem.toLowerCase()) && (stem.startsWith(".") || !n.startsWith(".")));
  if (!matches.length) return { value: typed, matches };
  if (matches.length === 1) return { value: typed.slice(0, cut) + matches[0] + "/", matches };
  let common = matches[0]!;
  for (const m of matches) while (!m.toLowerCase().startsWith(common.toLowerCase())) common = common.slice(0, -1);
  return { value: typed.slice(0, cut) + (common.length > stem.length ? common : stem), matches };
}
