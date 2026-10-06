import type { Tag } from "../lib/api";
import { tagCss } from "../lib/tags";

/** Finder-style overlapping color dots; colorless tags have none. */
export function TagDots({ tags }: { tags?: Tag[] }) {
  const colored = tags?.filter((t) => t.color > 0);
  if (!colored?.length) return null;
  return (
    <span title={tags!.map((t) => t.name).join(", ")} className="flex shrink-0 items-center">
      {colored.slice(0, 3).map((t, i) => (
        <span
          key={t.name}
          style={{ background: tagCss(t.color)! }}
          className={`size-2 rounded-full ring-1 ring-card ${i > 0 ? "-ml-0.5" : ""}`}
        />
      ))}
    </span>
  );
}
