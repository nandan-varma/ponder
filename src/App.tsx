import { homeDir } from "@tauri-apps/api/path";
import { getCurrentWindow } from "@tauri-apps/api/window";
import clsx from "clsx";
import { FolderX, SearchX } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { FolderBar } from "./components/FolderBar";
import { GridView } from "./components/GridView";
import { ListView } from "./components/ListView";
import { useAppearance } from "./lib/useAppearance";
import { openPrivacySettings } from "./lib/api";
import { attempt, toast } from "./lib/toast";
import { syncSettingsFile } from "./lib/settingsFile";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { TitleBar } from "./components/TitleBar";
import { Toasts } from "./components/Toasts";
import { listenForExternalDrops, useDropTarget } from "./lib/dnd";
import { DragGhost } from "./components/DragGhost";
import { FileDialogs } from "./components/FileDialogs";
import { Button } from "./components/ui";
import { useKeyboard } from "./lib/keyboard";
import { reload, useDirectorySync, useListing } from "./lib/listing";
import { installMenuBar } from "./lib/menu";
import { isSettings, isVirtual, pathLabel, previewCss, useActiveTab, useStore } from "./lib/store";
import { ignore } from "./lib/log";
import { markStartup, watchFirstListing } from "./lib/startup";
import { getTerminalHeight } from "./lib/terminalHeight";
import { checkForUpdates } from "./lib/update";

// Only the folder, its chrome and the list are needed at launch; panes, settings and
// dialogs are their own chunks, loaded when they first render.
const Terminal = lazy(() => import("./components/Terminal").then((m) => ({ default: m.Terminal })));
const Preview = lazy(() => import("./components/Preview").then((m) => ({ default: m.Preview })));
const Settings = lazy(() => import("./components/Settings").then((m) => ({ default: m.Settings })));
const BatchRename = lazy(() => import("./components/BatchRename").then((m) => ({ default: m.BatchRename })));
const Onboarding = lazy(() => import("./components/Onboarding").then((m) => ({ default: m.Onboarding })));

export default function App() {
  const ready = useStore((s) => s.home !== "");
  const previewOpen = useStore((s) => s.previewOpen);
  const terminalOpen = useStore((s) => s.terminalOpen);
  const activePath = useActiveTab()?.path;
  const settingsOpen = isSettings(activePath);
  const [focused, setFocused] = useState(true);
  const [startError, setStartError] = useState<string | null>(null);
  const dropTarget = useDropTarget();

  useEffect(() => {
    watchFirstListing();
    // Finding Home is all the first render waits for: one IPC. The settings file is applied
    // when it lands, and index.html has already painted its mirrored appearance values.
    const unSettings = homeDir()
      .then(async (h) => {
        useStore.getState().init(h);
        markStartup("ready");
        const stop = await syncSettingsFile(h).catch((e: unknown) => (toast(`Settings file: ${String(e)}`, "error"), undefined));
        // Release builds only: a dev build has no signed release to compare against. The
        // settings file decides whether this launch should look for one.
        if (!import.meta.env.DEV && useStore.getState().autoUpdate) void checkForUpdates(false);
        return stop;
      })
      .catch((e: unknown) => setStartError(String(e)));
    const unFocus = getCurrentWindow().onFocusChanged(({ payload }) => setFocused(payload));
    const unDrop = listenForExternalDrops();
    // The native menu bar costs a burst of IPCs; it can wait for idle.
    let stopMenu: (() => void) | undefined;
    let gone = false;
    const cancelIdle = onIdle(() => void installMenuBar().then((stop) => (gone ? stop() : (stopMenu = stop))));
    return () => {
      gone = true;
      cancelIdle();
      stopMenu?.();
      void unSettings.then((f) => f?.());
      void unFocus.then((f) => f());
      void unDrop.then((f) => f());
    };
  }, []);

  // The window starts hidden so it never shows the empty page; show it once the chrome is
  // committed to the DOM (WebKit paints it as the window appears). Not after a
  // requestAnimationFrame: a hidden window gets no frames, so that would wait for the
  // Rust safety net. A start with no Home folder still has something to say, so show that too.
  useEffect(() => {
    if (!ready && !startError) return;
    void getCurrentWindow().show().then(() => markStartup("shown")).catch(ignore("show window"));
  }, [ready, startError]);

  useDirectorySync();
  useWindowTitle();
  useKeyboard();
  useAppearance();

  if (!ready) {
    // Without a Home folder there's nothing to list; say so rather than show a blank window.
    return startError ? (
      <div className="flex h-full flex-col bg-chrome">
        <Notice icon={<FolderX size={28} strokeWidth={1.5} />} title="Ponder can’t find your Home folder" detail={startError} />
      </div>
    ) : null;
  }

  return (
    // The whole window is glass; the chrome tint is the lightest layer.
    <div className={clsx("flex h-full flex-col bg-chrome", !focused && "window-blurred")} onContextMenu={(e) => e.preventDefault()}>
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <Sidebar dropTarget={dropTarget} />
        <main data-drop={settingsOpen || isVirtual(activePath) ? undefined : activePath} className="mr-2 mb-2 flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-stroke bg-content shadow-card">
          {settingsOpen ? <Suspense fallback={null}><Settings /></Suspense> : <>
          <FolderBar />
          <div className="flex min-h-0 flex-1">
            <div className="flex min-w-0 flex-1 flex-col">
              <Content dropTarget={dropTarget} />
              <StatusBar />
            </div>
            {previewOpen && <PreviewPane />}
          </div>
          {terminalOpen && (
            <Suspense fallback={<section style={{ height: getTerminalHeight() }} className="shrink-0 glass-divider-top" />}>
              <Terminal />
            </Suspense>
          )}
          </>}
        </main>
      </div>
      <FileDialogs />
      <Suspense fallback={null}>
        <BatchRename />
      </Suspense>
      <DragGhost />
      <Toasts />
      <Suspense fallback={null}>
        <Onboarding />
      </Suspense>
    </div>
  );
}

function Content({ dropTarget }: { dropTarget: string | null }) {
  const view = useStore((s) => s.view);
  const filter = useStore((s) => s.filter);
  const error = useListing((s) => s.error);
  const entries = useListing((s) => s.entries);
  const loading = useListing((s) => s.loading);
  const path = useListing((s) => s.path);
  const permission = !!error && /operation not permitted|permission denied/i.test(error);
  const empty = !loading && !error && entries.length === 0;

  // With nothing on screen there's nothing to keep: the full-page notice is the honest answer.
  if (error && entries.length === 0) {
    return (
      <Notice icon={<FolderX size={28} strokeWidth={1.5} />} title="Can’t open this folder" detail={error}>
        <div className="mt-3 flex gap-2">
          <Button onClick={() => void reload(path)}>Try again</Button>
          {permission && <Button onClick={() => void attempt(openPrivacySettings)}>Open Full Disk Access settings</Button>}
        </div>
      </Notice>
    );
  }

  return (
    <div className={clsx("relative flex min-h-0 flex-1 flex-col", dropTarget === path && "bg-accent-soft/40")}>
      {/* A failed refresh keeps the last listing on screen under a compact, retryable banner. */}
      {error && (
        <div role="status" className="flex h-8 shrink-0 items-center gap-2 border-b border-stroke px-3.5 text-caption text-muted">
          <span className="min-w-0 flex-1 truncate" title={error}>
            Couldn’t refresh this folder: {error}
          </span>
          <button type="button" className="shrink-0 text-accent hover:underline" onClick={() => void reload(path)}>
            Retry
          </button>
          {permission && (
            <button type="button" className="shrink-0 text-accent hover:underline" onClick={() => void attempt(openPrivacySettings)}>
              Full Disk Access
            </button>
          )}
        </div>
      )}
      {view === "list" ? <ListView dropTarget={dropTarget} /> : <GridView dropTarget={dropTarget} />}
      {empty && (
        <div className="pointer-events-none absolute inset-0">
          {filter ? (
            <Notice icon={<SearchX size={28} strokeWidth={1.5} />} title={`Nothing here matches “${filter}”`} detail="Subfolder and content matches appear under the search field. Press esc to clear." />
          ) : (
            <Notice title="Empty folder" detail="Drop files here, or ⌥⌘N for a new file." />
          )}
        </div>
      )}
    </div>
  );
}

/** Holds the pane's width from the first frame, so preview code loading shifts nothing. */
function PreviewPane() {
  const width = useStore((s) => previewCss(s.previewWidth, s.sidebarWidth));
  return (
    <Suspense fallback={<aside style={{ width }} className="shrink-0 glass-divider-left" />}>
      <Preview />
    </Suspense>
  );
}

/** Runs `fn` when the browser is idle, so native setup never delays the first paint. */
function onIdle(fn: () => void) {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(fn, { timeout: 1000 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(fn, 0);
  return () => clearTimeout(id);
}

function Notice({ icon, title, detail, children }: { icon?: React.ReactNode; title: string; detail: string; children?: React.ReactNode }) {
  return (
    <div className="grid h-full flex-1 place-items-center p-8 text-center [animation:fade_200ms_ease-out]">
      <div className="flex max-w-sm flex-col items-center gap-2 text-xs text-muted">
        {icon && <span className="mb-1 text-faint">{icon}</span>}
        <div className="text-body font-medium text-fg">{title}</div>
        <div>{detail}</div>
        {children}
      </div>
    </div>
  );
}

/** The title is hidden in the chrome but names the window in Mission Control, the Dock and the Window menu. */
function useWindowTitle() {
  const path = useActiveTab()?.path;
  const home = useStore((s) => s.home);
  useEffect(() => {
    if (path) void getCurrentWindow().setTitle(pathLabel(path, home)).catch(ignore("set title"));
  }, [path, home]);
}
