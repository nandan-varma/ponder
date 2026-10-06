import { Command } from "cmdk";
import { CornerDownLeft, File, Folder } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, type Hit } from "../lib/api";
import { commands, open } from "../lib/commands";
import { glyphs } from "../lib/keys";
import { useListing } from "../lib/listing";
import { basename, dirname, tildify } from "../lib/path";
import { useStore } from "../lib/store";

/** ⌘P fuzzy-finds files under the current folder; ⌘K (or a leading `>`) runs commands. */
export function Palette() {
  const mode = useStore((s) => s.paletteOpen);
  const set = useStore((s) => s.set);
  const [query, setQuery] = useState("");

  useEffect(() => setQuery(mode === "commands" ? ">" : ""), [mode]);
  if (!mode) return null;

  const close = () => set({ paletteOpen: false });
  const isCommands = query.startsWith(">");

  return (
    <div className="fixed inset-0 z-50 flex justify-center bg-black/20 pt-[14vh] [animation:fade_120ms_ease-out]" onMouseDown={close}>
      <Command
        label={isCommands ? "Commands" : "Find files"}
        shouldFilter={isCommands}
        loop
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
          e.stopPropagation();
        }}
        className="flex h-fit max-h-[60vh] w-[640px] flex-col overflow-hidden rounded-2xl border border-stroke bg-popover shadow-[0_30px_80px_-20px_rgb(0_0_0/0.6)] backdrop-blur-2xl [animation:rise_180ms_var(--ease-out)]"
      >
        <Command.Input
          autoFocus
          value={query}
          onValueChange={setQuery}
          placeholder={isCommands ? "Run a command…" : "Search files by name or path…  (type > for commands)"}
          className="h-14 shrink-0 border-b border-stroke bg-transparent px-5 text-[15px] outline-none placeholder:text-faint"
        />
        <Command.List className="min-h-0 overflow-y-auto p-1.5 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-faint">
          {isCommands ? <Commands close={close} /> : <Files query={query} close={close} />}
        </Command.List>
      </Command>
    </div>
  );
}

const itemClass =
  "flex h-9 cursor-default items-center gap-2.5 rounded-lg px-3 text-[13px] text-muted data-[selected=true]:bg-accent-soft data-[selected=true]:text-fg";

function Commands({ close }: { close: () => void }) {
  const groups = useMemo(() => {
    const g = new Map<string, typeof commands>();
    for (const c of commands) if (c.enabled?.() !== false) g.set(c.group, [...(g.get(c.group) ?? []), c]);
    return [...g];
  }, []);
  return (
    <>
      <Command.Empty className="p-6 text-center text-xs text-faint">No matching commands</Command.Empty>
      {groups.map(([group, cmds]) => (
        <Command.Group key={group} heading={group}>
          {cmds.map((c) => (
            <Command.Item
              key={c.id}
              value={`${c.group} ${c.title}`}
              keywords={[c.id]}
              onSelect={() => {
                close();
                void c.run();
              }}
              className={itemClass}
            >
              <span className="flex-1">{c.title}</span>
              {c.shortcut && <kbd className="font-sans text-xs text-faint">{glyphs(c.shortcut)}</kbd>}
            </Command.Item>
          ))}
        </Command.Group>
      ))}
    </>
  );
}

function Files({ query, close }: { query: string; close: () => void }) {
  const root = useListing((s) => s.path);
  const home = useStore((s) => s.home);
  const [hits, setHits] = useState<Hit[]>([]);
  const [busy, setBusy] = useState(false);
  const typedPath = /^[~/]/.test(query) ? query.replace(/^~(?=\/|$)/, home) : null;

  useEffect(() => {
    if (typedPath) return setHits([]);
    let live = true;
    setBusy(true);
    const t = setTimeout(() => {
      api.search(root, query.trim()).then((h) => {
        if (!live || h === null) return;
        setHits(h);
        setBusy(false);
      });
    }, 40);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [root, query, typedPath]);

  const reveal = (h: Hit) => {
    close();
    if (h.isDir) return useStore.getState().navigate(h.path);
    useStore.getState().navigate(dirname(h.path), h.path);
  };

  return (
    <>
      {typedPath && (
        <Command.Item value="goto" onSelect={() => (close(), useStore.getState().navigate(typedPath))} className={itemClass}>
          <CornerDownLeft size={14} />
          <span className="flex-1">
            Go to <span className="font-mono">{tildify(typedPath, home)}</span>
          </span>
        </Command.Item>
      )}
      {!typedPath && !busy && !hits.length && <div className="p-6 text-center text-xs text-faint">No files found in {tildify(root, home)}</div>}
      {hits.map((h) => (
        <Command.Item
          key={h.path}
          value={h.path}
          onSelect={() => reveal(h)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && e.metaKey) {
              close();
              void open({ path: h.path, name: basename(h.path), targetKind: h.isDir ? "dir" : "file" });
            }
          }}
          className={itemClass}
        >
          {h.isDir ? <Folder size={14} className="shrink-0" /> : <File size={14} className="shrink-0" />}
          <Highlighted text={h.rel} indices={h.indices} />
        </Command.Item>
      ))}
      {hits.length > 0 && (
        <div className="px-2.5 pt-1.5 pb-1 text-[11px] text-faint">
          ↩ reveal · {glyphs("mod+enter")} open · searching {tildify(root, home)}
        </div>
      )}
    </>
  );
}

/** Bolds the matched characters; the file name is emphasised over its directory. */
function Highlighted({ text, indices }: { text: string; indices: number[] }) {
  const chars = Array.from(text);
  const hit = new Set(indices);
  const nameStart = text.lastIndexOf("/") + 1;
  return (
    <span className="min-w-0 flex-1 truncate">
      {chars.map((c, i) => (
        <span key={i} className={hit.has(i) ? "font-semibold text-accent" : i < nameStart ? "text-faint" : "text-fg"}>
          {c}
        </span>
      ))}
    </span>
  );
}
