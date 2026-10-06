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
  const [failed, setFailed] = useState(false);
  const thumb = thumbnail && !failed && THUMBNAILS.has(extname(entry.name)) && entry.size < 30_000_000;
  return (
    <img
      src={thumb ? assetUrl(entry.path) : iconUrl(entry.path, size)}
      onError={() => setFailed(true)}
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      draggable={false}
      className={thumb ? "rounded object-contain shadow-[0_0_0_0.5px_var(--color-stroke),0_2px_6px_rgb(0_0_0/0.2)]" : "object-contain"}
      style={{ width: size, height: size }}
      alt=""
    />
  );
});
