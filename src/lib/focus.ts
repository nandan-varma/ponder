import { useListing } from "./listing";
import { useStore } from "./store";

/** Focuses the row for `path` without moving the list, falling back to its scroll container. */
export function focusRow(path?: string | null) {
  const row = path ? document.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`) : null;
  (row ?? document.querySelector<HTMLElement>("[data-list]"))?.focus({ preventScroll: true });
}

/** Brings the keyboard back to the listing after an action: the cursor row, else the first row. */
export function refocusList() {
  const cursor = useStore.getState().selection.at(-1) ?? useListing.getState().entries[0]?.path;
  focusRow(cursor);
}
