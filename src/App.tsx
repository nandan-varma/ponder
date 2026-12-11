import { homeDir } from "@tauri-apps/api/path";
import { getCurrentWindow } from "@tauri-apps/api/window";
import clsx from "clsx";
import { FolderX, SearchX } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { FolderBar } from "./components/FolderBar";
import { GridView } from "./components/GridView";
import { ListView } from "./components/ListView";
import { Preview } from "./components/Preview";
import { Settings } from "./components/Settings";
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
import { BatchRename } from "./components/BatchRename";
import { Onboarding } from "./components/Onboarding";
import { Button } from "./components/ui";
import { useKeyboard } from "./lib/keyboard";
import { reload, useDirectorySync, useListing } from "./lib/listing";
import { installMenuBar } from "./lib/menu";
import { isSettings, pathLabel, useActiveTab, useStore } from "./lib/store";
import { ignore } from "./lib/log";
import { checkForUpdates } from "./lib/update";

// xterm is a large chunk only needed once the terminal is opened.
const Terminal = lazy(() => import("./components/Terminal").then((m) => ({ default: m.Terminal })));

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
    // Settings load before the first render, so the window opens with them applied.
    const unSettings = homeDir()
      .then(async (h) => {
        const stop = await syncSettingsFile(h).catch((e: unknown) => (toast(`Settings file: ${String(e)}`, "error"), undefined));
        useStore.getState().init(h);
        return stop;
      })
      .catch((e: unknown) => setStartError(String(e)));
    const unFocus = getCurrentWindow().onFocusChanged(({ payload }) => setFocused(payload));
    const unDrop = listenForExternalDrops();
    const unMenu = installMenuBar();
    // Release builds only: a dev build has no signed release to compare against.
    if (!import.meta.env.DEV) void checkForUpdates(false);
    return () => {
      void unMenu.then((f) => f());
      void unSettings.then((f) => f?.());
      void unFocus.then((f) => f());
      void unDrop.then((f) => f());
    };
  }, []);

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
        <main data-drop={settingsOpen ? undefined : activePath} className="mr-2 mb-2 flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-stroke bg-transparent shadow-card">
          {settingsOpen ? <Settings /> : <>
          <FolderBar />
          <div className="flex min-h-0 flex-1">
            <div className="flex min-w-0 flex-1 flex-col">
              <Content dropTarget={dropTarget} />
              <StatusBar />
            </div>
            {previewOpen && <Preview />}
          </div>
          {terminalOpen && (
            <Suspense>
              <Terminal />
            </Suspense>
          )}
          </>}
        </main>
      </div>
      <FileDialogs />
      <BatchRename />
      <DragGhost />
      <Toasts />
      <Onboarding />
    </div>
  );
}

function Content({ dropTarget }: { dropTarget: string | null }) {
  const view = useStore((s) => s.view);
  const filter = useStore((s) => s.filter);
  const error = useListing((s) => s.error);
  const empty = useListing((s) => !s.loading && s.entries.length === 0);
  const path = useListing((s) => s.path);

  if (error) {
    return (
      <Notice icon={<FolderX size={28} strokeWidth={1.5} />} title="Can’t open this folder" detail={error}>
        <div className="mt-3 flex gap-2">
          <Button onClick={() => void reload(path)}>Try again</Button>
          {/operation not permitted|permission denied/i.test(error) && <Button onClick={() => void attempt(openPrivacySettings)}>Open Full Disk Access settings</Button>}
        </div>
      </Notice>
    );
  }

  return (
    <div className={clsx("relative flex min-h-0 flex-1 flex-col", dropTarget === path && "bg-accent-soft/40")}>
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
