import clsx from "clsx";
import { AppWindow, Code2, Download, FileText, Folder, HardDrive, House, Monitor, Pin, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { api, type Place } from "../lib/api";
import { basename } from "../lib/path";
import { useActiveTab, useStore } from "../lib/store";

const ICONS: Record<string, LucideIcon> = {
  home: House,
  desktop: Monitor,
  documents: FileText,
  downloads: Download,
  code: Code2,
  applications: AppWindow,
  drive: HardDrive,
};

interface Item {
  path: string;
  name: string;
  icon: LucideIcon;
}

const toItem = (p: Place): Item => ({ path: p.path, name: p.name, icon: ICONS[p.icon] ?? Folder });
const folderItem = (path: string, home: string): Item => ({
  path,
  name: path === home ? "Home" : basename(path),
  icon: Folder,
});

export function Sidebar({ dropTarget }: { dropTarget: string | null }) {
  const [[places, volumes], setPlaces] = useState<[Place[], Place[]]>([[], []]);
  const width = useStore((s) => s.sidebarWidth);
  const pinned = useStore((s) => s.pinned);
  const recent = useStore((s) => s.recent);
  const home = useStore((s) => s.home);
  const current = useActiveTab()?.path;

  useEffect(() => {
    const load = () => void api.places().then(setPlaces);
    load();
    // Volumes come and go; refresh when the window regains focus.
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, []);

  const placePaths = new Set(places.map((p) => p.path));
  const recents = recent.filter((p) => p !== current && !pinned.includes(p) && !placePaths.has(p)).slice(0, 5);

  return (
    <aside style={{ width }} className="relative flex shrink-0 flex-col">
      <nav className="flex-1 overflow-y-auto px-2 pt-1 pb-3">
        {pinned.length > 0 && (
          <Section title="Pinned" items={pinned.map((p) => folderItem(p, home))} current={current} dropTarget={dropTarget} pinned />
        )}
        <Section title="Places" items={places.map(toItem)} current={current} dropTarget={dropTarget} />
        {recents.length > 0 && (
          <Section title="Recent" items={recents.map((p) => folderItem(p, home))} current={current} dropTarget={dropTarget} />
        )}
        {volumes.length > 0 && <Section title="Volumes" items={volumes.map(toItem)} current={current} dropTarget={dropTarget} />}
      </nav>
      <Resizer />
    </aside>
  );
}

function Section({
  title,
  items,
  current,
  dropTarget,
  pinned,
}: {
  title: string;
  items: Item[];
  current?: string;
  dropTarget: string | null;
  pinned?: boolean;
}) {
  const { navigate, togglePin } = useStore.getState();
  return (
    <section className="mb-4">
      <h3 className="px-2.5 pb-1 text-[11px] font-medium text-faint">{title}</h3>
      {items.map(({ path, name, icon: Icon }) => {
        const active = current === path;
        return (
          <button
            key={path}
            data-drop={path}
            title={path}
            onClick={() => navigate(path)}
            className={clsx(
              "group flex h-[30px] w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] transition-colors duration-150",
              active ? "bg-raised text-fg" : "text-muted hover:bg-hover hover:text-fg",
              dropTarget === path && "bg-accent-soft text-fg ring-1 ring-accent/60",
            )}
          >
            <Icon size={15} strokeWidth={1.75} className={clsx("shrink-0", active ? "text-accent" : "text-faint group-hover:text-muted")} />
            <span className="min-w-0 flex-1 truncate">{name}</span>
            {pinned && (
              <span
                role="button"
                aria-label="Unpin"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePin(path);
                }}
                className="grid size-5 place-items-center rounded-md text-faint opacity-0 group-hover:opacity-100 hover:text-fg"
              >
                <Pin size={11} className="fill-current" />
              </span>
            )}
          </button>
        );
      })}
    </section>
  );
}

function Resizer() {
  const set = useStore((s) => s.set);
  return (
    <div
      className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize"
      onMouseDown={(e) => {
        e.preventDefault();
        const move = (ev: MouseEvent) => set({ sidebarWidth: Math.min(340, Math.max(170, ev.clientX)) });
        const up = () => {
          window.removeEventListener("mousemove", move);
          window.removeEventListener("mouseup", up);
        };
        window.addEventListener("mousemove", move);
        window.addEventListener("mouseup", up);
      }}
    />
  );
}
