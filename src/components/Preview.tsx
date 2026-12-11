import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { Code2, Copy, Eye, Folder, LoaderCircle, SquareArrowOutUpRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { run } from "../lib/commands";
import { IconButton, Splitter } from "./ui";
import { assetUrl, api, isDir, type ArchiveListing, type Entry, type TextPreview } from "../lib/api";
import { ARCHIVE, formatDate, formatSize, kindLabel } from "../lib/format";
import { useListing } from "../lib/listing";
import { extname } from "../lib/path";
import { trackMouse } from "../lib/pointer";
import { hexRows, parseDelimited, prettyJson } from "../lib/preview";
import { pathLabel, PREVIEW_WIDTH, previewCss, resizedWidth, useStore } from "../lib/store";
import { attempt, toast } from "../lib/toast";
import { FileIcon } from "./FileIcon";
import { codeInfo, highlight } from "../lib/highlight";

const IMAGE = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "ico", "heic"]);
const VIDEO = new Set(["mp4", "mov", "webm", "m4v"]);
const AUDIO = new Set(["mp3", "wav", "m4a", "aac", "flac", "ogg"]);
const FONT = new Set(["ttf", "otf", "woff", "woff2"]);
const TEXT_MAX = 128 * 1024;
const HEX_MAX = 4096;
const TABLE_ROWS = 200;

/**
 * `value`, but while it changes rapidly (holding an arrow key) only once it rests, so
 * skipped-over files aren't read, highlighted or decoded. A lone change applies at once.
 */
function useSettled<T>(value: T, wait = 90): T {
  const [settled, setSettled] = useState(value);
  const last = useRef(0);
  useEffect(() => {
    const now = performance.now();
    const burst = now - last.current < wait;
    last.current = now;
    if (!burst) return setSettled(() => value);
    const t = setTimeout(() => setSettled(() => value), wait);
    return () => clearTimeout(t);
  }, [value, wait]);
  return settled;
}

/** A promise's result, reset while `deps` change; `undefined` while pending, `null` on failure. */
function useAsync<T>(load: () => Promise<T>, deps: unknown[]): T | null | undefined {
  const [value, setValue] = useState<T | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setValue(undefined);
    load().then(
      (v) => live && setValue(v),
      () => live && setValue(null),
    );
    return () => {
      live = false;
    };
  }, deps);
  return value;
}

export function Preview() {
  const selection = useStore((s) => s.selection);
  const width = useStore((s) => previewCss(s.previewWidth, s.sidebarWidth));
  const entries = useListing((s) => s.entries);
  const cwd = useListing((s) => s.path);
  const home = useStore((s) => s.home);
  const entry = useSettled(selection.length === 1 ? entries.find((e) => e.path === selection[0]) : undefined);

  return (
    <aside style={{ width }} className="relative flex shrink-0 flex-col overflow-hidden glass-divider-left">
      <Resizer />
      {entry ? (
        <EntryPreview key={entry.path + entry.modified} entry={entry} />
      ) : (
        <div className="grid flex-1 place-items-center p-6 text-center text-xs text-faint">
          {selection.length > 1 ? `${selection.length} items selected` : `${entries.length} items in ${pathLabel(cwd, home)}`}
        </div>
      )}
    </aside>
  );
}

function Resizer() {
  const set = useStore((s) => s.set);
  const width = useStore((s) => s.previewWidth);
  const clamp = (w: number) => Math.min(PREVIEW_WIDTH.max, Math.max(PREVIEW_WIDTH.min, w));
  return (
    <Splitter
      label="Resize preview"
      value={width}
      {...PREVIEW_WIDTH}
      onStep={(d) => set({ previewWidth: clamp(width - d) })}
      className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize"
      onMouseDown={(e) => {
        e.preventDefault();
        const [x0, stored, shown] = [e.clientX, useStore.getState().previewWidth, e.currentTarget.parentElement!.offsetWidth];
        trackMouse((ev) => set({ previewWidth: resizedWidth(stored, shown, x0 - ev.clientX, PREVIEW_WIDTH) }));
      }}
      onDoubleClick={() => set({ previewWidth: 320 })}
    />
  );
}

function EntryPreview({ entry }: { entry: Entry }) {
  const ext = extname(entry.name);
  const units = useStore((s) => s.sizeUnits);
  const folder = isDir(entry);
  const media = !folder && (IMAGE.has(ext) || VIDEO.has(ext) || AUDIO.has(ext) || ext === "pdf");
  // Images and videos report their size once decoded; the row is reserved so it doesn't pop in.
  const dimensioned = !folder && (IMAGE.has(ext) || VIDEO.has(ext));
  const [dims, setDims] = useState<string | null>(null);

  return (
    <>
      <div className="min-h-0 flex-1 overflow-auto [scrollbar-gutter:stable]">
        {folder ? (
          <FolderSummary entry={entry} />
        ) : media ? (
          <Media entry={entry} ext={ext} onDimensions={setDims} />
        ) : FONT.has(ext) ? (
          <FontSample entry={entry} />
        ) : ARCHIVE.test(entry.name) ? (
          <Archive entry={entry} />
        ) : (
          <TextOrBinary entry={entry} ext={ext} />
        )}
      </div>
      <dl className="shrink-0 space-y-1.5 border-t border-stroke px-4 pt-3 pb-4 text-xs">
        <div className="mb-3 flex items-center gap-1">
          <div className="min-w-0 flex-1 truncate text-body font-semibold select-text" title={entry.name}>
            {entry.name}
          </div>
          <IconButton label="Quick Look" shortcut="space" onClick={() => run("file.quicklook")}>
            <Eye size={14} />
          </IconButton>
          <IconButton label="Open in Editor" shortcut="mod+shift+o" onClick={() => run("open.editor")}>
            <Code2 size={14} />
          </IconButton>
          <IconButton label="Copy path" shortcut="alt+mod+c" onClick={() => run("edit.copyPath")}>
            <Copy size={14} />
          </IconButton>
          <IconButton label="Open" shortcut="mod+o" onClick={() => run("file.open")}>
            <SquareArrowOutUpRight size={14} />
          </IconButton>
        </div>
        <Meta label="Kind" value={kindLabel(entry)} />
        {dimensioned && <Meta label="Dimensions" value={dims ?? "—"} />}
        {!folder && <Meta label="Size" value={`${formatSize(entry.size, units)}${entry.size >= (units === "binary" ? 1024 : 1000) ? ` (${entry.size.toLocaleString()} bytes)` : ""}`} />}
        <Meta label="Modified" value={formatDate(entry.modified)} />
        <Meta label="Created" value={formatDate(entry.created)} />
        <Meta label="Where" value={entry.path} mono />
      </dl>
    </>
  );
}

function Meta({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex gap-3">
      <dt className="w-16 shrink-0 text-faint">{label}</dt>
      <dd className={`min-w-0 break-all text-muted select-text ${mono ? "font-mono text-caption" : ""}`}>{value}</dd>
    </div>
  );
}

/** Shown only if loading outlasts a short delay, so fast reads don't flash. */
function Loading() {
  return (
    <Centered>
      <LoaderCircle size={16} className="text-faint [animation:fade_150ms_ease-out_250ms_both,spin_1s_linear_infinite]" aria-label="Loading preview" />
    </Centered>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="grid h-full min-h-48 place-items-center p-6">{children}</div>;
}

/** A sticky strip above a preview: what it is on the left, actions on the right. */
function Bar({ children, copy }: { children: React.ReactNode; copy?: string }) {
  return (
    <div className="sticky top-0 z-10 flex h-7 items-center gap-2 border-b border-stroke bg-chrome px-3 text-caption text-faint">
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {copy !== undefined && (
        <button
          className="rounded px-1 hover:text-fg"
          onClick={() =>
            attempt(async () => {
              await writeText(copy);
              toast("Copied contents");
            })
          }
        >
          Copy
        </button>
      )}
    </div>
  );
}

function Media({ entry, ext, onDimensions }: { entry: Entry; ext: string; onDimensions: (d: string) => void }) {
  const src = assetUrl(entry.path);
  if (VIDEO.has(ext))
    return (
      <video
        src={src}
        controls
        className="w-full"
        onLoadedMetadata={(e) => onDimensions(`${e.currentTarget.videoWidth} × ${e.currentTarget.videoHeight}`)}
      />
    );
  if (AUDIO.has(ext))
    return (
      <Centered>
        <div className="flex w-full flex-col items-center gap-4">
          <FileIcon entry={entry} size={96} />
          <audio src={src} controls className="w-full" />
        </div>
      </Centered>
    );
  if (ext === "pdf") return <iframe src={src} title={entry.name} className="h-full min-h-96 w-full border-0" />;
  return (
    <Centered>
      <img
        src={src}
        alt=""
        decoding="async"
        draggable={false}
        onLoad={(e) => e.currentTarget.naturalWidth && onDimensions(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)}
        className="max-h-[60vh] max-w-full rounded-lg object-contain shadow-media"
      />
    </Centered>
  );
}

function TextOrBinary({ entry, ext }: { entry: Entry; ext: string }) {
  const text = useAsync(
    () => (entry.size > 20_000_000 ? Promise.resolve(null) : api.readText(entry.path, TEXT_MAX)),
    [entry.path, entry.size],
  );
  if (text === undefined) return <Loading />;
  if (text === null) return <Hex entry={entry} />;
  if (!text.truncated && (ext === "csv" || ext === "tsv")) return <Table text={text.text} sep={ext === "tsv" ? "\t" : ","} />;
  return <Code text={text} name={ext || entry.name} />;
}

/** Syntax highlighting gets slower with size; past this the rest of a file stays plain. */
const HIGHLIGHT_MAX = 40_000;

/** Lines without the empty one a final newline leaves. */
function splitLines(text: string) {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

function Code({ text, name }: { text: TextPreview; name: string }) {
  const info = useAsync(() => codeInfo(name), [name]);
  const body = info?.lang === "json" && !text.truncated ? prettyJson(text.text) : text.text;
  const cut = body.length > HIGHLIGHT_MAX ? body.lastIndexOf("\n", HIGHLIGHT_MAX) + 1 || HIGHLIGHT_MAX : body.length;
  const head = body.slice(0, cut);
  const rest = body.slice(cut);
  const [rendered, setRendered] = useState<{ head: string; html: string } | null>(null);
  useEffect(() => {
    let live = true;
    highlight(head, name).then(
      (h) => live && h && setRendered({ head, html: h }),
      () => {}, // fall back to plain text
    );
    return () => {
      live = false;
    };
  }, [head, name]);
  // Never show markup for text that has since changed (a JSON file is formatted after the first render).
  const html = rendered?.head === head ? rendered.html : null;

  const lines = splitLines(body);
  const headLines = splitLines(head);
  const restLines = splitLines(rest);
  const digits = String(lines.length).length;
  return (
    <>
      <Bar copy={text.truncated ? undefined : body}>
        {info?.label ?? "Plain text"} · {lines.length.toLocaleString()} {lines.length === 1 ? "line" : "lines"}
        {body !== text.text && " · formatted"}
      </Bar>
      <div
        style={{ "--gutter": `${digits + 2}ch` } as React.CSSProperties}
        className="px-3 py-2 font-mono text-caption leading-[1.6] select-text [&_code]:[counter-reset:line] [&_pre]:!bg-transparent [&_.line]:relative [&_.line]:block [&_.line]:min-h-[1.6em] [&_.line]:pl-[var(--gutter)] [&_.line]:break-words [&_.line]:whitespace-pre-wrap [&_.line]:before:absolute [&_.line]:before:left-0 [&_.line]:before:w-[calc(var(--gutter)-1ch)] [&_.line]:before:pr-[1ch] [&_.line]:before:text-right [&_.line]:before:text-faint [&_.line]:before:select-none [&_.line]:before:[content:counter(line)] [&_.line]:before:[counter-increment:line]"
      >
        {html ? (
          <div dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <pre>
            <code>
              {headLines.map((l, i) => (
                <span key={i} className="line">
                  {l}
                </span>
              ))}
            </code>
          </pre>
        )}
        {restLines.length > 0 && (
          <pre>
            {/* Continue the line numbering where the highlighted part stopped. */}
            <code style={{ counterReset: `line ${headLines.length}` }}>
              {restLines.map((l, i) => (
                <span key={i} className="line">
                  {l}
                </span>
              ))}
            </code>
          </pre>
        )}
        {text.truncated && <div className="mt-2 text-faint">… preview truncated</div>}
      </div>
    </>
  );
}

function Table({ text, sep }: { text: string; sep: string }) {
  // papaparse is its own chunk, so the table appears once it has loaded.
  const table = useAsync(() => parseDelimited(text, sep, TABLE_ROWS + 1), [text, sep]);
  if (!table) return <Loading />;
  const [head = [], ...rows] = table;
  return (
    <>
      <Bar copy={text}>
        {sep === "\t" ? "TSV" : "CSV"} · {head.length} columns · {rows.length === TABLE_ROWS ? `first ${TABLE_ROWS}` : rows.length} rows
      </Bar>
      <table className="w-max min-w-full border-collapse text-caption select-text">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i} className="sticky top-7 border-b border-stroke bg-chrome px-2 py-1 text-left font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="odd:bg-hover/40">
              {r.map((c, j) => (
                <td key={j} className="max-w-60 truncate px-2 py-0.5 text-muted" title={c}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Hex({ entry }: { entry: Entry }) {
  const units = useStore((s) => s.sizeUnits);
  const bytes = useAsync(() => api.readBytes(entry.path, HEX_MAX), [entry.path]);
  if (!bytes?.length)
    return (
      <Centered>
        <FileIcon entry={entry} size={128} />
      </Centered>
    );
  return (
    <>
      <Bar>
        Binary · first {formatSize(bytes.length, units)}
      </Bar>
      <div className="px-3 py-2 font-mono text-2xs leading-[1.6] whitespace-pre select-text">
        {hexRows(bytes).map((r) => (
          <div key={r.offset}>
            <span className="text-faint select-none">{r.offset}  </span>
            <span className="text-muted">{r.hex.padEnd(48)}</span>
            <span className="text-faint">  {r.ascii}</span>
          </div>
        ))}
      </div>
    </>
  );
}

function FontSample({ entry }: { entry: Entry }) {
  const [family, setFamily] = useState<string | null>(null);
  useEffect(() => {
    const face = new FontFace(`preview-${crypto.randomUUID()}`, `url("${assetUrl(entry.path)}")`);
    face.load().then(
      () => {
        document.fonts.add(face);
        setFamily(face.family);
      },
      () => {},
    );
    return () => void document.fonts.delete(face);
  }, [entry.path]);
  if (!family)
    return (
      <Centered>
        <FileIcon entry={entry} size={128} />
      </Centered>
    );
  return (
    <div style={{ fontFamily: family }} className="space-y-3 p-4 break-words text-fg select-text">
      <div className="text-5xl">Aa Gg</div>
      <div className="text-xl">The quick brown fox jumps over the lazy dog</div>
      <div className="text-sm text-muted">ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789 {"{}[]()<>=/*&%$#@!?"}</div>
    </div>
  );
}

function Archive({ entry }: { entry: Entry }) {
  const units = useStore((s) => s.sizeUnits);
  const list = useAsync<ArchiveListing>(() => api.listArchive(entry.path), [entry.path]);
  if (list === undefined) return <Loading />;
  if (!list)
    return (
      <Centered>
        <FileIcon entry={entry} size={128} />
      </Centered>
    );
  const files = list.entries.filter((e) => !e.isDir);
  const total = files.reduce((n, e) => n + e.size, 0);
  return (
    <>
      <Bar>
        {list.truncated ? `first ${list.entries.length}` : files.length.toLocaleString()} files · {formatSize(total, units)} uncompressed
      </Bar>
      <ul className="px-3 py-1.5 text-caption">
        {list.entries.map((e) => (
          <li key={e.name} className="flex gap-2 py-px">
            <span className={`min-w-0 flex-1 truncate font-mono ${e.isDir ? "text-faint" : "text-muted"}`} title={e.name}>
              {e.name}
            </span>
            {!e.isDir && <span className="shrink-0 text-faint">{formatSize(e.size, units)}</span>}
          </li>
        ))}
      </ul>
    </>
  );
}

function FolderSummary({ entry }: { entry: Entry }) {
  const units = useStore((s) => s.sizeUnits);
  const list = useAsync(() => api.listDir(entry.path), [entry.path]);
  const visible = list?.filter((e) => !e.hidden) ?? [];
  const dirs = visible.filter(isDir).length;
  const files = visible.filter((e) => !isDir(e));
  const latest = visible.reduce((m, e) => Math.max(m, e.modified), 0);
  return (
    <Centered>
      <div className="flex flex-col items-center gap-3 text-center">
        <FileIcon entry={entry} size={128} />
        {list === undefined && <LoaderCircle size={14} className="text-faint [animation:fade_150ms_ease-out_250ms_both,spin_1s_linear_infinite]" aria-label="Loading folder" />}
        {list === null && <div className="text-xs text-faint">Can’t read this folder</div>}
        {list && (
          <div className="space-y-0.5 text-xs text-muted">
            <div>
              {dirs > 0 && (
                <>
                  <Folder size={11} className="mr-1 inline align-[-1px]" />
                  {dirs} {dirs === 1 ? "folder" : "folders"}
                  {files.length > 0 && " · "}
                </>
              )}
              {files.length > 0 && `${files.length} ${files.length === 1 ? "file" : "files"}`}
              {!visible.length && "Empty"}
            </div>
            {files.length > 0 && <div className="text-faint">{formatSize(files.reduce((n, e) => n + e.size, 0), units)} in files at this level</div>}
            {latest > 0 && <div className="text-faint">Last change {formatDate(latest)}</div>}
            {list.length > visible.length && <div className="text-faint">+{list.length - visible.length} hidden</div>}
          </div>
        )}
      </div>
    </Centered>
  );
}
