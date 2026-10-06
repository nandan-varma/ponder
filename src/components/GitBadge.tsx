import type { GitStatus } from "../lib/api";

const STYLE: Record<GitStatus, { color: string; label: string; title: string }> = {
  M: { color: "var(--color-git-m)", label: "M", title: "Modified" },
  A: { color: "var(--color-git-a)", label: "A", title: "Added" },
  D: { color: "var(--color-git-d)", label: "D", title: "Deleted" },
  R: { color: "var(--color-git-m)", label: "R", title: "Renamed" },
  U: { color: "var(--color-git-u)", label: "!", title: "Conflict" },
  "?": { color: "var(--color-git-q)", label: "U", title: "Untracked" },
};

/** Files show the status letter; folders show a dot meaning "something inside changed". */
export function GitBadge({ status, folder }: { status: GitStatus; folder: boolean }) {
  const s = STYLE[status];
  return folder ? (
    <span title={`Contains ${s.title.toLowerCase()} files`} className="size-1.5 rounded-full" style={{ background: s.color }} />
  ) : (
    <span title={s.title} className="font-mono text-[10px] font-semibold" style={{ color: s.color }}>
      {s.label}
    </span>
  );
}
