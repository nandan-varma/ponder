import { memo, useState } from "react";
import { iconUrl, thumbUrl, type Entry } from "../lib/api";
import { extname } from "../lib/path";

const THUMBNAILS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "ico"]);
/** Thumbnails already decoded once; remounting tiles (virtualized scrolling) show them without the fade-in. */
const seen = new Set<string>();
const SEEN_MAX = 2_000;
const markSeen = (src: string) => {
  seen.add(src);
  // Sets iterate in insertion order: drop the oldest past the cap.
  if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value!);
};

/** Finder's own icon via the `icon:` protocol; image files can show their content instead. */
export const FileIcon = memo(function FileIcon({
  entry,
  size,
  thumbnail = false,
}: {
  entry: Pick<Entry, "path" | "name" | "size"> & Partial<Pick<Entry, "modified">>;
  size: number;
  thumbnail?: boolean;
}) {
  const src = thumbnail ? thumbUrl(entry.path, size, entry.modified ?? 0) : "";
  const [failed, setFailed] = useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const thumb = thumbnail && failed !== src && THUMBNAILS.has(extname(entry.name));
  // The icon only stands in until the thumbnail loads; behind it, it would show through transparency and letterboxing.
  const loaded = thumb && (loadedSrc === src || seen.has(src));
  return (
    <span data-icon className="relative inline-block shrink-0" style={{ width: size, height: size }}>
      {!loaded && <img
        src={iconUrl(entry.path, size)}
        width={size} height={size} loading="lazy" decoding="async" draggable={false}
        className="absolute inset-0 object-contain"
        style={{ width: size, height: size }} alt=""
      />}
      {thumb && <img
        key={src}
        src={src}
        onLoad={() => {
          markSeen(src);
          setLoadedSrc(src);
        }}
        onError={() => setFailed(src)}
        loading="lazy" decoding="async" draggable={false}
        // Sized to the image's own aspect so the rounding and shadow hug it, not the square.
        className="absolute inset-0 m-auto max-h-full max-w-full rounded shadow-[0_0_0_0.5px_var(--color-stroke),0_2px_6px_rgb(0_0_0/0.2)]"
        style={{ opacity: loaded ? 1 : 0 }} alt=""
      />}
    </span>
  );
});
