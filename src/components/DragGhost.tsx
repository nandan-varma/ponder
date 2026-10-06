import { Copy, CornerDownRight } from "lucide-react";
import { useDrag } from "../lib/dnd";
import { basename } from "../lib/path";
import { FileIcon } from "./FileIcon";

/** Follows the pointer during an in-window drag and says what a drop will do. */
export function DragGhost() {
  const drag = useDrag();
  if (!drag?.paths) return null;
  const { paths, target, copy, x, y } = drag;
  const first = paths[0]!;
  return (
    <div
      className="pointer-events-none fixed z-50 flex items-center gap-2 rounded-lg border border-stroke bg-popover py-1 pr-2.5 pl-1.5 text-xs shadow-[0_10px_30px_-8px_rgb(0_0_0/0.5)] backdrop-blur-xl"
      style={{ left: x + 14, top: y + 10 }}
    >
      <FileIcon entry={{ path: first, name: basename(first), size: 0 }} size={20} />
      <span className="max-w-48 truncate">{paths.length > 1 ? `${paths.length} items` : basename(first)}</span>
      {target && (
        <span className="flex items-center gap-1 text-accent">
          {copy ? <Copy size={11} /> : <CornerDownRight size={11} />}
          {target.startsWith("ponder:") ? "Pin" : `${copy ? "Copy" : "Move"} to ${basename(target)}`}
        </span>
      )}
    </div>
  );
}
