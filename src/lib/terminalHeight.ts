/**
 * The built-in terminal panel's height in px. App's lazy fallback and the panel
 * itself read it, so opening the terminal reserves the same space before xterm loads.
 */
let stored = 260;

/** Clamped to what fits the window, as the panel's own splitter is. */
export const getTerminalHeight = () => Math.min(window.innerHeight - 200, Math.max(120, stored));

export const setTerminalHeight = (height: number) => {
  stored = height;
};
