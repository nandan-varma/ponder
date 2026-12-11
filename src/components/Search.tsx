import clsx from "clsx";
import { LoaderCircle, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, type Hit, type LineHit } from "../lib/api";
import { open, selectFirst } from "../lib/commands";
import { glyphs } from "../lib/keys";
import { useListing } from "../lib/listing";
import { basename, dirname, tildify } from "../lib/path";
import { parseQuery } from "../lib/query";
import { isVirtual, useStore } from "../lib/store";
import { useDelayed } from "../lib/useDelayed";
import { rankHits } from "../lib/visits";
import { FileIcon } from "./FileIcon";
import { Kbd } from "./ui";
import { quiet } from "../lib/log";

type Result = { path: string; isDir: boolean };

/**
 * One search field: typing narrows the current folder in place (via `store.filter`), while ranked
 * matches from subfolders and then file contents stream into the panel below.
 */
export function SearchField() {
  const query = useStore((s) => s.filter);
  const set = useStore((s) => s.set);
  const home = useStore((s) => s.home);
  const root = useListing((s) => s.path);
  const showHidden = useStore((s) => s.showHidden);
  const here = useListing((s) => s.entries.length);
  const loading = useListing((s) => s.loading);
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [names, setNames] = useState<Hit[]>([]);
  const [lines, setLines] = useState<LineHit[]>([]);
  const [busy, setBusy] = useState(false);
  // A walk that finishes in a frame shouldn't flash a spinner.
  const showBusy = useDelayed(busy);
  const [active, setActive] = useState(-1);
  const recentSearches = useStore((s) => s.recentSearches);
  const { text: q, filters, filtered } = parseQuery(query);

  const remember = (search = query) => {
    const value = search.trim();
    if (!value) return;
    const recentSearches = [value, ...useStore.getState().recentSearches.filter((s) => s !== value)].slice(0, 10);
    set({ recentSearches });
  };

  useEffect(() => {
    setActive(-1);
    // A tag view has no subfolders to walk; the query still narrows its listing.
    if ((!q && !filtered) || isVirtual(root)) {
      void api.cancelSearch().catch(quiet);
      setNames([]);
      setLines([]);
      setBusy(false);
      return;
    }
    let live = true;
    setBusy(true);
    setNames([]);
    setLines([]);
    // The backend bails out of a superseded walk by generation, so a new query never cancels
    // one; only clearing the field or closing the search does. Debounced so fast typing doesn't
    // start a walk per keystroke, and longer for real queries, which go on to grep contents.
    const t = setTimeout(() => {
      let found: LineHit[] = [];
      setLines([]);
      api
        .search(root, q, { ...filters, hidden: showHidden, contents: useStore.getState().searchContents }, (e) => {
          if (!live) return;
          // Direct children already show in the narrowed listing.
          if (e.kind === "names") setNames(rankHits(e.hits.filter((h) => h.rel.includes("/")), useStore.getState().visits));
          else if (e.kind === "content") setLines((found = [...found, ...e.hits]));
          else setBusy(false);
        })
        .catch(() => live && setBusy(false));
    }, q.length >= 3 ? 150 : 50);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [root, query, showHidden]);

  // Closing the search or leaving the view is the only thing that should stop a walk.
  useEffect(
    () => () => {
      void api.cancelSearch().catch(quiet);
    },
    [],
  );

  const results: Result[] = [...names, ...lines.map((l) => ({ path: l.path, isDir: false }))];

  useEffect(() => {
    document.querySelector(`[data-result="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const toListing = () => {
    input.current?.blur();
    selectFirst();
  };
  const reveal = ({ path, isDir }: Result) => {
    remember();
    input.current?.blur();
    if (isDir) return useStore.getState().navigate(path);
    useStore.getState().visit(path, true);
    useStore.getState().navigate(dirname(path), path);
  };
  const launch = ({ path, isDir }: Result) => void open({ path, name: basename(path), targetKind: isDir ? "dir" : "file" });

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    const r = results[active];
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!results.length) toListing();
      else setActive(Math.min(active + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive(Math.max(active - 1, -1));
    } else if (e.key === "Enter") {
      remember();
      if (!r) toListing();
      else if (e.metaKey) launch(r);
      else reveal(r);
    } else if (e.key === "Escape") {
      if (query) set({ filter: "" });
      else input.current?.blur();
    }
  };

  const row = (i: number) => ({
    type: "button" as const,
    "data-result": i,
    onMouseMove: () => setActive(i),
    onFocus: () => setActive(i),
    onKeyDown: (e: React.KeyboardEvent) => e.stopPropagation(),
    onClick: () => reveal(results[i]!),
    className: clsx(
      "flex h-8 w-full cursor-default items-center gap-2.5 rounded-lg px-2.5 text-left text-body focus-visible:outline-2 focus-visible:outline-focus",
      i === active ? "bg-accent-soft text-fg" : "text-muted",
    ),
  });

  return (
    <div className="relative shrink" onFocusCapture={() => setFocused(true)} onBlurCapture={(e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
    }}>
      <label
        className={clsx(
          "flex h-8 w-72 items-center gap-2 rounded-lg px-2.5 transition-[background-color,box-shadow] duration-150",
          focused ? "bg-hover ring-1 ring-focus/60" : "bg-hover/60 hover:bg-hover",
        )}
      >
        <Search size={14} className={clsx("shrink-0", focused ? "text-accent" : "text-faint")} />
        <input
          id="search"
          ref={input}
          value={query}
          onChange={(e) => set({ filter: e.target.value })}
          onKeyDown={onKeyDown}
          placeholder="Search"
          title="Filter with ext:ts, kind:image, size:>10mb, or modified:<7d"
          spellCheck={false}
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-faint"
        />
        {query ? (
          <button aria-label="Clear search" onKeyDown={(e) => e.stopPropagation()} onClick={() => set({ filter: "" })} className="text-faint hover:text-fg">
            <X size={13} />
          </button>
        ) : (
          <Kbd shortcut="mod+f" />
        )}
      </label>

      {focused && !query && recentSearches.length > 0 && (
        <div onMouseDown={(e) => e.preventDefault()} className="absolute top-full right-0 z-40 mt-1.5 w-72 rounded-xl border border-stroke bg-popover p-1.5 shadow-popover backdrop-blur-2xl">
          <Heading>Recent searches</Heading>
          {recentSearches.map((s) => (
            <button key={s} onKeyDown={(e) => e.stopPropagation()} onClick={() => { remember(s); set({ filter: s }); input.current?.focus(); }} className="block w-full truncate rounded-lg px-2.5 py-1.5 text-left text-xs text-muted hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-focus">{s}</button>
          ))}
        </div>
      )}
      {focused && (q || filtered) && (
        <div
          onMouseDown={(e) => e.preventDefault()}
          className="absolute top-full right-0 z-40 mt-1.5 flex max-h-[60vh] w-[min(560px,80vw)] flex-col overflow-hidden rounded-xl border border-stroke bg-popover shadow-popover backdrop-blur-2xl [animation:rise_160ms_var(--ease-out)]"
        >
          <div className="flex h-8 shrink-0 items-center gap-2 border-b border-stroke px-3 text-caption text-faint">
            <span className={clsx(active === -1 && "text-muted")}>
              {/* Not while the folder is still loading: its entries are [] until they arrive. */}
              {!loading && `${here} ${here === 1 ? "match" : "matches"} in this folder`}
            </span>
            <span className="flex-1" />
            {showBusy && <LoaderCircle size={12} className="animate-spin" />}
            <span>
              ↑↓ move · ↩ reveal · {glyphs("mod+enter")} open
            </span>
          </div>
          <div className="min-h-0 overflow-y-auto p-1.5 [scrollbar-gutter:stable]">
            {names.length > 0 && <Heading>In subfolders</Heading>}
            {names.map((h, i) => (
              <button key={h.path} aria-label={`Reveal ${h.rel}`} {...row(i)}>
                <FileIcon entry={{ path: h.path, name: basename(h.path), size: 0 }} size={16} />
                <Highlighted text={h.rel} indices={h.indices} />
              </button>
            ))}
            {lines.length > 0 && <Heading>In file contents</Heading>}
            {lines.map((l, j) => (
              <button key={`${l.path}:${l.line}`} aria-label={`Reveal ${l.rel}, line ${l.line}`} {...row(names.length + j)}>
                <FileIcon entry={{ path: l.path, name: basename(l.path), size: 0 }} size={16} />
                <span className="w-44 shrink-0 truncate text-fg" title={l.rel}>
                  {basename(l.path)}
                  <span className="ml-1 font-mono text-caption text-faint">:{l.line}</span>
                </span>
                <Snippet text={l.text} query={q} />
              </button>
            ))}
            {!busy && !results.length && !isVirtual(root) && (
              <div className="px-3 py-4 text-center text-xs text-faint">No matches in subfolders of {tildify(root, home)}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return <div className="px-2.5 pt-2 pb-1 text-caption font-semibold text-faint">{children}</div>;
}

/** Bolds the matched characters; the file name is emphasised over its directory. */
function Highlighted({ text, indices }: { text: string; indices: number[] }) {
  const hit = new Set(indices);
  const nameStart = text.lastIndexOf("/") + 1;
  return (
    <span className="min-w-0 flex-1 truncate">
      {Array.from(text).map((c, i) => (
        <span key={i} className={hit.has(i) ? "font-semibold text-accent" : i < nameStart ? "text-faint" : "text-fg"}>
          {c}
        </span>
      ))}
    </span>
  );
}

/** A matching line with every case-insensitive occurrence of the query highlighted. */
function Snippet({ text, query }: { text: string; query: string }) {
  const parts = text.split(new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "i"));
  return (
    <span className="min-w-0 flex-1 truncate font-mono text-caption text-faint">
      {parts.map((p, i) => (i % 2 ? <mark key={i} className="rounded-sm bg-accent-soft px-px text-fg">{p}</mark> : p))}
    </span>
  );
}
