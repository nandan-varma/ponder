import clsx from "clsx";
import { Ban, CornerDownRight } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useDrag } from "../lib/dnd";
import { basename } from "../lib/path";
import { FileIcon } from "./FileIcon";

/** Follows the pointer during a drag and says what a drop will do. */
export function DragGhost() {
  const drag = useDrag();
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  // Measured so the ghost can stay inside the window near the right and bottom edges.
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (box) setSize((s) => (s.w === box.width && s.h === box.height ? s : { w: box.width, h: box.height }));
  }, [drag?.action, drag?.paths, drag?.count, drag?.lead]);

  if (!drag) return null;
  const { paths, action, ok, count, lead, x, y } = drag;
  // The action applies to fewer items than are selected when some aren't transferable.
  const items = count || paths?.length || 0;
  const first = lead ?? paths?.[0];
  const left = Math.max(4, Math.min(x + 14, innerWidth - size.w - 4));
  const top = Math.max(4, Math.min(y + 10, innerHeight - size.h - 4));
  return (
    <div
      ref={ref}
      className="pointer-events-none fixed top-0 left-0 z-50 flex items-center gap-2 rounded-lg border border-stroke bg-popover py-1 pr-2.5 pl-1.5 text-xs shadow-popover backdrop-blur-xl"
      style={{ transform: `translate3d(${left}px, ${top}px, 0)` }}
    >
      {first && (
        <>
          <FileIcon entry={{ path: first, name: basename(first), size: 0 }} size={20} />
          <span className="max-w-48 truncate">{items > 1 ? `${items} items` : basename(first)}</span>
        </>
      )}
      {action && (
        <span className={clsx("flex items-center gap-1", ok ? "text-accent" : "text-muted")}>
          {ok ? <CornerDownRight size={11} /> : <Ban size={11} />}
          {action}
        </span>
      )}
    </div>
  );
}
