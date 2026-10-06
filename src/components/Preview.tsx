import { Code2, Copy, Eye, SquareArrowOutUpRight } from "lucide-react";
import { useEffect, useState } from "react";
import { run } from "../lib/commands";
import { IconButton } from "./ui";
import { assetUrl, api, isDir, type Entry, type TextPreview } from "../lib/api";
import { formatDate, formatSize, kindLabel } from "../lib/format";
import { useListing } from "../lib/listing";
import { extname } from "../lib/path";
import { useStore } from "../lib/store";
import { FileIcon } from "./FileIcon";
import { highlight } from "../lib/highlight";

const IMAGE = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "ico", "heic"]);
const VIDEO = new Set(["mp4", "mov", "webm", "m4v"]);
const AUDIO = new Set(["mp3", "wav", "m4a", "aac", "flac", "ogg"]);

export function Preview() {
  const selection = useStore((s) => s.selection);
  const entries = useListing((s) => s.entries);
  const cwd = useListing((s) => s.path);
  const entry = selection.length === 1 ? entries.find((e) => e.path === selection[0]) : undefined;

  return (
    <aside className="flex w-[320px] shrink-0 flex-col overflow-hidden border-l border-stroke">
      {entry ? (
        <EntryPreview key={entry.path + entry.modified} entry={entry} />
      ) : (
        <div className="grid flex-1 place-items-center p-6 text-center text-xs text-faint">
          {selection.length > 1 ? `${selection.length} items selected` : `${entries.length} items in ${cwd.split("/").pop() || "/"}`}
        </div>
      )}
    </aside>
  );
}

function EntryPreview({ entry }: { entry: Entry }) {
  const ext = extname(entry.name);
  const folder = isDir(entry);
  const media = !folder && (IMAGE.has(ext) || VIDEO.has(ext) || AUDIO.has(ext) || ext === "pdf");

  return (
    <>
      <div className="min-h-0 flex-1 overflow-auto">
        {folder ? (
          <FolderSummary entry={entry} />
        ) : media ? (
          <Media entry={entry} ext={ext} />
        ) : (
          <TextOrIcon entry={entry} ext={ext} />
        )}
      </div>
      <dl className="shrink-0 space-y-1.5 border-t border-stroke px-4 pt-3 pb-4 text-xs">
        <div className="mb-3 flex items-center gap-1">
          <div className="min-w-0 flex-1 truncate text-[13px] font-semibold select-text" title={entry.name}>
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
        {!folder && <Meta label="Size" value={`${formatSize(entry.size)}${entry.size >= 1000 ? ` (${entry.size.toLocaleString()} bytes)` : ""}`} />}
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
      <dd className={`min-w-0 break-all text-muted select-text ${mono ? "font-mono text-[11px]" : ""}`}>{value}</dd>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="grid h-full min-h-48 place-items-center p-6">{children}</div>;
}

function Media({ entry, ext }: { entry: Entry; ext: string }) {
  const src = assetUrl(entry.path);
  if (VIDEO.has(ext)) return <video src={src} controls className="w-full" />;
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
      <img src={src} alt="" draggable={false} className="max-h-[60vh] max-w-full rounded-lg object-contain shadow-[0_0_0_0.5px_var(--color-stroke),0_8px_24px_-6px_rgb(0_0_0/0.4)]" />
    </Centered>
  );
}

function TextOrIcon({ entry, ext }: { entry: Entry; ext: string }) {
  const [text, setText] = useState<TextPreview | null | undefined>(undefined);
  const [html, setHtml] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    if (entry.size > 20_000_000) return setText(null);
    api.readText(entry.path, 128 * 1024).then(
      (t) => live && setText(t),
      () => live && setText(null),
    );
    return () => {
      live = false;
    };
  }, [entry.path, entry.size]);

  useEffect(() => {
    let live = true;
    setHtml(null);
    if (text)
      highlight(text.text, ext || entry.name).then(
        (h) => live && setHtml(h),
        () => {}, // fall back to plain text
      );
    return () => {
      live = false;
    };
  }, [text, ext, entry.name]);

  if (text === undefined) return null;
  if (text === null)
    return (
      <Centered>
        <FileIcon entry={entry} size={128} />
      </Centered>
    );
  return (
    <div className="p-4 font-mono text-[11px] leading-[1.6] select-text">
      {html ? (
        <div className="[&_pre]:break-words [&_pre]:whitespace-pre-wrap" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre className="break-words whitespace-pre-wrap">{text.text}</pre>
      )}
      {text.truncated && <div className="mt-2 text-faint">… preview truncated</div>}
    </div>
  );
}

function FolderSummary({ entry }: { entry: Entry }) {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    api.listDir(entry.path).then(
      (l) => live && setCount(l.filter((e) => !e.hidden).length),
      () => live && setCount(null),
    );
    return () => {
      live = false;
    };
  }, [entry.path]);
  return (
    <Centered>
      <div className="flex flex-col items-center gap-3">
        <FileIcon entry={entry} size={128} />
        {count !== null && <span className="text-xs text-muted">{count} items</span>}
      </div>
    </Centered>
  );
}
