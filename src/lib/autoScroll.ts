/** Distance from a scroller's edge where auto-scrolling starts. */
export const EDGE = 40;
/** Fastest auto-scroll: pixels per frame. */
export const MAX_SPEED = 20;

/**
 * How far to scroll this frame: negative toward the top, positive toward the bottom, 0 away
 * from both edges. The speed ramps as the pointer nears the edge.
 */
export function edgeScroll(top: number, bottom: number, y: number, margin = EDGE, max = MAX_SPEED): number {
  const fromTop = y - top;
  const fromBottom = bottom - y;
  if (fromTop < margin) return -Math.max(1, Math.round(max * (1 - Math.max(0, fromTop) / margin)));
  if (fromBottom < margin) return Math.max(1, Math.round(max * (1 - Math.max(0, fromBottom) / margin)));
  return 0;
}

/** The nearest ancestor of `el` that scrolls vertically, if any. */
function scrollerFrom(el: Element | null): HTMLElement | null {
  for (let node = el; node instanceof HTMLElement; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (/(auto|scroll)/.test(overflow) && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

/** The scrolling pane under the pointer: the file list or grid, the sidebar, the terminal. */
export const scrollerAt = (x: number, y: number) => scrollerFrom(document.elementFromPoint(x, y));

/** Scrolls the pane under the pointer by one frame's worth; returns whether it moved. */
export function autoScrollFrame(x: number, y: number): boolean {
  const node = scrollerAt(x, y);
  if (!node) return false;
  const rect = node.getBoundingClientRect();
  const delta = edgeScroll(rect.top, rect.bottom, y);
  if (!delta) return false;
  const before = node.scrollTop;
  node.scrollTop = before + delta;
  return node.scrollTop !== before;
}
