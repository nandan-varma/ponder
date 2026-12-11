import { useEffect, useRef } from "react";
import { api } from "../lib/api";
import { refocusList } from "../lib/focus";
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

  // If the row unmounts mid-rename (its folder was left, the row was filtered out) the
  // keyboard must not stay trapped in a rename that has no field any more.
  useEffect(
    () => () => {
      if (useStore.getState().renaming === path) useStore.getState().set({ renaming: null });
    },
    [path],
  );

  // Enter leaves focus on the removed field (the browser moves it to the body), so the list gets it
  // back; a click on another control keeps that control's focus instead.
  const refocusAfter = () =>
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) refocusList();
    });

  const commit = async (value: string | null) => {
    if (done.current) return;
    done.current = true;
    const { set, select } = useStore.getState();
    set({ renaming: null });
    refocusAfter();
    if (value === null || value === name || !value.trim()) return;
    const next = await attempt(() => api.rename(path, value.trim()));
    if (!next) return;
    record(`Rename of “${name}”`, { t: "move", pairs: [[path, next]] });
    await reload();
    if (useListing.getState().path === dirname(next)) select([next]);
    refocusAfter();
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
      className={`min-w-0 rounded-md bg-popover px-1.5 text-fg ring-1 ring-focus outline-none select-text ${className ?? ""}`}
    />
  );
}
