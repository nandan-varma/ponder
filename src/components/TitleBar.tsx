import { closestCenter, DndContext, type DragEndEvent } from "@dnd-kit/core";
import { horizontalListSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import clsx from "clsx";
import { useEffect, useMemo, useRef } from "react";
import { PanelRight, Plus, SquareTerminal, X } from "lucide-react";
import { useDropTarget } from "../lib/dnd";
import { popupMenu, type Item } from "../lib/menu";
import { pathLabel, tabLabels, useStore, type Tab } from "../lib/store";
import { IconButton, useSortSensors } from "./ui";

/** Window chrome: tabs live here, beside the traffic lights, like a browser. */
export function TitleBar() {
  const tabs = useStore((s) => s.tabs);
  const activeId = useStore((s) => s.activeId);
  const home = useStore((s) => s.home);
  const sidebarWidth = useStore((s) => s.sidebarWidth);
  const previewOpen = useStore((s) => s.previewOpen);
  const terminalOpen = useStore((s) => s.terminalOpen);
  const { newTab, toggle, moveTab } = useStore.getState();
  const dropTarget = useDropTarget();
  const sensors = useSortSensors();
  // Folders with the same name (two `src` tabs) show their parent so they stay tellable apart.
  const labels = useMemo(() => tabLabels(tabs, home), [tabs, home]);
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over && active.id !== over.id)
      moveTab(
        String(active.id),
        tabs.findIndex((t) => t.id === over.id),
      );
  };

  return (
    <header data-tauri-drag-region className="flex h-11 shrink-0 items-center gap-2 pr-2">
      {/* Clears the traffic lights and lines tabs up with the content card. */}
      <div data-tauri-drag-region style={{ width: sidebarWidth }} className="shrink-0" />

      <div data-tauri-drag-region className="flex min-w-0 flex-1 items-center gap-1">
        {/* Tabs shrink to a readable minimum, then scroll. */}
        <div role="tablist" aria-label="Tabs" className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={tabs.map((t) => t.id)} strategy={horizontalListSortingStrategy}>
              {tabs.map((t) => (
                <TabItem
                  key={t.id}
                  tab={t}
                  active={t.id === activeId}
                  closable={tabs.length > 1}
                  label={labels.get(t.id) ?? pathLabel(t.path, home)}
                  dropping={dropTarget === t.path}
                />
              ))}
            </SortableContext>
          </DndContext>
        </div>
        <IconButton label="New tab" shortcut="mod+t" onClick={() => newTab()} className="size-6">
          <Plus size={14} />
        </IconButton>
        <div data-tauri-drag-region className="h-full min-w-6 flex-1" />
      </div>

      <IconButton label="Terminal" shortcut="ctrl+`" active={terminalOpen} onClick={() => toggle("terminalOpen")}>
        <SquareTerminal size={15} />
      </IconButton>
      <IconButton label="Preview" shortcut="mod+shift+p" active={previewOpen} onClick={() => toggle("previewOpen")}>
        <PanelRight size={15} />
      </IconButton>
    </header>
  );
}

function TabItem({ tab: t, active, closable, label, dropping }: { tab: Tab; active: boolean; closable: boolean; label: string; dropping: boolean }) {
  // Pointer-only tab sorting: dnd-kit's role/tabIndex would claim keyboard support it lacks.
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: t.id });
  const { selectTab, closeTab } = useStore.getState();
  const el = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (active) el.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);
  return (
    <div
      ref={(node) => {
        setNodeRef(node);
        el.current = node;
      }}
      {...listeners}
      role="tab"
      aria-selected={active}
      title={t.path}
      // Files dragged onto a tab move into its folder.
      data-drop={t.path}
      data-drop-tab={t.id}
      data-drop-spring="1"
      style={{
        transform: transform ? `translate3d(${transform.x}px, 0, 0)` : undefined,
        transition,
      }}
      onMouseDown={(e) => (e.button === 1 ? closeTab(t.id) : e.button === 0 && selectTab(t.id))}
      onContextMenu={(e) => {
        e.preventDefault();
        void tabMenu(t.id);
      }}
      className={clsx(
        "group relative flex h-8 w-40 min-w-40 shrink-0 items-center rounded-[10px] pr-6 pl-3 text-xs transition-[background-color,box-shadow,color] duration-150",
        active ? "glass-tab-active text-fg" : "border border-transparent text-muted hover:bg-hover hover:text-fg",
        dropping && "bg-accent-soft text-fg ring-1 ring-accent/60",
        isDragging && "z-10 shadow-raised",
      )}
    >
      <span className="truncate">{label}</span>
      {closable && (
        <button
          // Not a tab stop: a tab holds no focusable children; ⌘W and the context menu close it from the keyboard.
          tabIndex={-1}
          aria-label={`Close ${label}`}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => {
            e.stopPropagation();
            closeTab(t.id);
          }}
          className="absolute right-1 grid size-5 place-items-center rounded-md text-faint opacity-0 transition-opacity group-hover:opacity-100 hover:bg-hover hover:text-fg"
        >
          <X size={11} />
        </button>
      )}
    </div>
  );
}

async function tabMenu(id: string) {
  const st = useStore.getState();
  const i = st.tabs.findIndex((t) => t.id === id);
  const tab = st.tabs[i];
  if (!tab) return;
  const sep: Item = { item: "Separator" };
  await popupMenu([
    { text: "New Tab", action: () => st.newTab(tab.path) },
    { text: "Duplicate Tab", action: () => st.duplicateTab(id) },
    {
      text: st.pinned.includes(tab.path) ? "Unpin Folder" : "Pin Folder",
      action: () => st.togglePin(tab.path),
    },
    { text: "Copy Path", action: () => void writeText(tab.path) },
    sep,
    {
      text: "Close Tab",
      enabled: st.tabs.length > 1,
      action: () => st.closeTab(id),
    },
    {
      text: "Close Other Tabs",
      enabled: st.tabs.length > 1,
      action: () => st.closeOtherTabs(id),
    },
    {
      text: "Close Tabs to the Right",
      enabled: i < st.tabs.length - 1,
      action: () => st.closeOtherTabs(id, true),
    },
    sep,
    {
      text: "Reopen Closed Tab",
      accelerator: "Cmd+Shift+T",
      enabled: st.closedTabs.length > 0,
      action: () => st.reopenTab(),
    },
  ]);
}
