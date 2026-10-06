import type { GitInfo } from "./api";

/** Tooltip for the branch chip. */
export function gitTitle(git: Pick<GitInfo, "dirty" | "ahead" | "behind">, root: string) {
  const parts = [`Git repository at ${root}`];
  if (git.dirty) parts.push(`${git.dirty} changed file${git.dirty === 1 ? "" : "s"}`);
  parts.push(git.ahead === null ? "No upstream branch" : `${git.ahead} ahead, ${git.behind} behind upstream`);
  return parts.join("\n");
}
