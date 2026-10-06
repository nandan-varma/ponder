export const basename = (p: string) => (p === "/" ? "/" : (p.split("/").filter(Boolean).pop() ?? p));

export const dirname = (p: string) => {
  const i = p.replace(/\/+$/, "").lastIndexOf("/");
  return i <= 0 ? "/" : p.slice(0, i);
};

export const join = (dir: string, name: string) => (dir.endsWith("/") ? dir + name : `${dir}/${name}`);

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
