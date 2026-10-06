import { memo, useState } from "react";
import { assetUrl, iconUrl, type Entry } from "../lib/api";
import { extname } from "../lib/path";

const THUMBNAILS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "ico"]);

/** Finder's own icon via the `icon:` protocol; image files can show their content instead. */
export const FileIcon = memo(function FileIcon({
  entry,
  size,
  thumbnail = false,
}: {
  entry: Pick<Entry, "path" | "name" | "size">;
  size: number;
  thumbnail?: boolean;
}) {
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const [loadedPath, setLoadedPath] = useState<string | null>(null);
  const thumb = thumbnail && failedPath !== entry.path && THUMBNAILS.has(extname(entry.name)) && entry.size < 30_000_000;
  // The icon only stands in until the thumbnail loads; behind it, it would show through transparency and letterboxing.
  const loaded = thumb && loadedPath === entry.path;
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }}>
      {!loaded && <img
        src={iconUrl(entry.path, size)}
        width={size} height={size} loading="lazy" decoding="async" draggable={false}
        className="absolute inset-0 object-contain"
        style={{ width: size, height: size }} alt=""
      />}
      {thumb && <img
        key={entry.path}
        src={assetUrl(entry.path)}
        onLoad={() => setLoadedPath(entry.path)}
        onError={() => setFailedPath(entry.path)}
        loading="lazy" decoding="async" draggable={false}
        // Sized to the image's own aspect so the rounding and shadow hug it, not the square.
        className="absolute inset-0 m-auto max-h-full max-w-full rounded shadow-[0_0_0_0.5px_var(--color-stroke),0_2px_6px_rgb(0_0_0/0.2)]"
        style={{ opacity: loaded ? 1 : 0 }} alt=""
      />}
    </span>
  );
});
