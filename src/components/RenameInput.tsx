import { useEffect, useRef } from "react";
import { api } from "../lib/api";
import { reload, useListing } from "../lib/listing";
import { dirname } from "../lib/path";
import { useStore } from "../lib/store";
import { attempt } from "../lib/toast";
import { record } from "../lib/undo";

/** Inline rename field. Selects the stem first, like Finder. */
export function RenameInput({ path, name, className }: { path: string; name: string; className?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    const el = ref.current!;
    el.focus();
    const dot = name.lastIndexOf(".");
    el.setSelectionRange(0, dot > 0 ? dot : name.length);
  }, [name]);

  const commit = async (value: string | null) => {
    if (done.current) return;
    done.current = true;
    const { set, select } = useStore.getState();
    set({ renaming: null });
    if (value === null || value === name || !value.trim()) return;
    const next = await attempt(() => api.rename(path, value.trim()));
    if (!next) return;
    record(`Rename of “${name}”`, { t: "move", pairs: [[path, next]] });
    await reload();
    if (useListing.getState().path === dirname(next)) select([next]);
  };

  return (
    <input
      ref={ref}
      defaultValue={name}
      spellCheck={false}
      autoCorrect="off"
      onBlur={(e) => void commit(e.currentTarget.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") void commit(e.currentTarget.value);
        if (e.key === "Escape") void commit(null);
      }}
      onMouseDown={(e) => e.stopPropagation()}
      className={`min-w-0 rounded-md bg-popover px-1.5 text-fg ring-1 ring-accent outline-none select-text ${className ?? ""}`}
    />
  );
}
