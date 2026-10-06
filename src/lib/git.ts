import type { GitInfo } from "./api";

/** Tooltip for the branch chip. */
export function gitTitle(git: Pick<GitInfo, "dirty" | "ahead" | "behind">, root: string) {
  const parts = [`Git repository at ${root}`];
  if (git.dirty) parts.push(`${git.dirty} changed file${git.dirty === 1 ? "" : "s"}`);
  parts.push(git.ahead === null ? "No upstream branch" : `${git.ahead} ahead, ${git.behind} behind upstream`);
  return parts.join("\n");
}

/** `path` relative to the repository root (`.` for the root), or null outside it. */
export function repoRelative(path: string, root: string) {
  const r = root.replace(/\/+$/, "");
  if (path === r) return ".";
  return path.startsWith(r + "/") ? path.slice(r.length + 1) : null;
}
