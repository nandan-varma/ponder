import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { CornerDownLeft, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { spawn, type IPty } from "tauri-pty";
import { TERMINAL_ZONE } from "../lib/dropTarget";
import { useListing } from "../lib/listing";
import { tildify } from "../lib/path";
import { trackMouse } from "../lib/pointer";
import { isVirtual, useStore } from "../lib/store";
import { getTerminalHeight, setTerminalHeight } from "../lib/terminalHeight";
import { toast } from "../lib/toast";
import { Splitter } from "./ui";

const dark = window.matchMedia("(prefers-color-scheme: dark)");

/** A color token resolved to the rgb() string xterm parses; a probe resolves hsl() and mixes. */
function token(name: string, fallback: string) {
  const probe = document.createElement("span");
  probe.style.color = `var(${name}, ${fallback})`;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

/** The ANSI palette lives in the theme tokens, so the terminal is readable in light and dark. */
const ANSI: Record<string, string> = {
  black: "--ansi-black",
  red: "--ansi-red",
  green: "--ansi-green",
  yellow: "--ansi-yellow",
  blue: "--ansi-blue",
  magenta: "--ansi-magenta",
  cyan: "--ansi-cyan",
  white: "--ansi-white",
  brightBlack: "--ansi-bright-black",
  brightRed: "--ansi-bright-red",
  brightGreen: "--ansi-bright-green",
  brightYellow: "--ansi-bright-yellow",
  brightBlue: "--ansi-bright-blue",
  brightMagenta: "--ansi-bright-magenta",
  brightCyan: "--ansi-bright-cyan",
  brightWhite: "--ansi-bright-white",
};

/** Built from the theme tokens, so it follows light/dark; transparent so the terminal sits on the card's glass. */
function theme(): ITheme {
  const style = getComputedStyle(document.documentElement);
  const accent = token("--accent", "CanvasText");
  const ansi = Object.fromEntries(Object.entries(ANSI).map(([key, name]) => [key, style.getPropertyValue(name).trim()]));
  return {
    background: style.getPropertyValue("--terminal-bg").trim() || "transparent",
    foreground: token("--fg", "CanvasText"),
    cursor: accent,
    selectionBackground: accent.replace("rgb(", "rgba(").replace(")", ", 0.25)"),
    ...ansi,
  };
}

const clampHeight = (h: number) => Math.min(window.innerHeight - 200, Math.max(120, h));
const quote = (p: string) => `'${p.replaceAll("'", `'\\''`)}'`;

/** Built-in shell. Starts in the current folder; "cd here" follows the browser. */
export function Terminal() {
  const host = useRef<HTMLDivElement>(null);
  const pty = useRef<IPty | null>(null);
  // A tag or Settings view has no folder on disk to start in.
  const [cwd, setCwd] = useState(() => {
    const here = useListing.getState().path;
    return isVirtual(here) ? useStore.getState().home : here;
  });
  const path = useListing((s) => s.path);
  const home = useStore((s) => s.home);
  // Shared with App's lazy fallback, so the panel doesn't change size when xterm arrives.
  const [height, setHeight] = useState(getTerminalHeight);
  useEffect(() => setTerminalHeight(height), [height]);

  useEffect(() => {
    const term = new XTerm({
      fontFamily: '"SF Mono", Menlo, monospace',
      fontSize: useStore.getState().terminalFontSize,
      lineHeight: 1.25,
      cursorBlink: true,
      allowProposedApi: true,
      macOptionIsMeta: true,
      allowTransparency: true,
      theme: theme(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current!);
    fit.fit();

    const shell = spawn(useStore.getState().shell || "/bin/zsh", ["-l"], {
      cols: term.cols,
      rows: term.rows,
      cwd,
      env: { TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "Ponder" },
    });
    pty.current = shell;
    // Set on unmount: the killed shell's late output and exit must not touch
    // the disposed xterm or close a panel that a remount has reopened.
    let disposed = false;
    const decoder = new TextDecoder();
    shell.onData((d) => !disposed && term.write(typeof d === "string" ? d : decoder.decode(d, { stream: true })));
    shell.onExit(({ exitCode }) => {
      if (disposed) return;
      if (exitCode !== 0) toast(`Shell exited with code ${exitCode}`, "error");
      useStore.getState().set({ terminalOpen: false });
    });
    term.onData((d) => shell.write(d));
    term.onResize(({ cols, rows }) => shell.resize(cols, rows));

    const ro = new ResizeObserver(() => fit.fit());
    ro.observe(host.current!);
    const onScheme = () => (term.options.theme = theme());
    dark.addEventListener("change", onScheme);
    const unsub = useStore.subscribe((s, prev) => {
      if (s.terminalFontSize !== prev.terminalFontSize) {
        term.options.fontSize = s.terminalFontSize;
        fit.fit();
      }
    });
    term.focus();

    return () => {
      disposed = true;
      ro.disconnect();
      unsub();
      dark.removeEventListener("change", onScheme);
      shell.kill();
      term.dispose();
    };
    // The shell lives for the panel's lifetime; cwd changes go through "cd here".
  }, []);

  // A file dropped on the terminal becomes its quoted path on the input line, never a copy.
  useEffect(() => {
    const onInsert = (e: Event) => {
      const paths = (e as CustomEvent<string[]>).detail;
      if (!paths?.length) return;
      pty.current?.write(paths.map(quote).join(" ") + " ");
      host.current?.querySelector("textarea")?.focus();
    };
    window.addEventListener("ponder:terminal-insert", onInsert);
    return () => window.removeEventListener("ponder:terminal-insert", onInsert);
  }, []);

  const cdHere = () => {
    pty.current?.write(`\x15cd ${quote(path)}\r`);
    setCwd(path);
    host.current?.querySelector("textarea")?.focus();
  };

  return (
    <section style={{ height }} data-drop={TERMINAL_ZONE} className="relative flex shrink-0 flex-col glass-divider-top">
      <Splitter
        label="Resize terminal"
        horizontal
        value={height}
        min={120}
        max={window.innerHeight - 200}
        onStep={(d) => setHeight(clampHeight(height - d))}
        className="absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize"
        onMouseDown={(e) => {
          e.preventDefault();
          const startY = e.clientY;
          const startH = height;
          trackMouse((ev) => setHeight(clampHeight(startH + startY - ev.clientY)));
        }}
      />
      <div className="flex h-8 shrink-0 items-center gap-2 px-3 text-caption text-muted">
        <span className="font-medium text-fg">Terminal</span>
        <span className="truncate font-mono">{tildify(cwd, home)}</span>
        <div className="flex-1" />
        {path !== cwd && !isVirtual(path) && (
          <button onClick={cdHere} className="flex items-center gap-1 rounded-md bg-accent-soft px-2 py-0.5 text-fg">
            <CornerDownLeft size={11} className="text-accent" /> cd to {tildify(path, home)}
          </button>
        )}
        <button aria-label="Close terminal" onClick={() => useStore.getState().set({ terminalOpen: false })} className="grid size-5 place-items-center rounded-md hover:bg-hover hover:text-fg">
          <X size={12} />
        </button>
      </div>
      <div ref={host} className="min-h-0 flex-1 px-3 pb-1" />
    </section>
  );
}
