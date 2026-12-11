import type { SortKey } from "../../lib/format";
import { COLUMNS, COLUMN_IDS, toggleColumn } from "../../lib/columns";
import { Group, Note, Row, Segmented, Select, Switch, Title, useSettings } from "./ui";

export function FilesPage() {
  const s = useSettings();
  return (
    <>
      <Title title="Files" description="How folders are listed and what file actions do." />
      <Group title="Browsing" keys={["defaultView", "sort", "foldersFirst", "showHidden", "dateFormat", "sizeUnits", "gitBadges", "thumbnails", "previewOpen"]}>
        <Row label="Default view" hint="Used when Ponder opens.">
          <Segmented label="Default view" value={s.defaultView} options={{ list: "List", grid: "Icons" }} onChange={(defaultView) => s.set({ defaultView, view: defaultView })} />
        </Row>
        <Row label="Sort by" hint="Clicking a column header overrides this.">
          <Select value={s.sort.key} onChange={(key) => s.set({ sort: { ...s.sort, key: key as SortKey } })}
            options={{ name: "Name", modified: "Date modified", created: "Date created", size: "Size", kind: "Kind", ext: "Extension" }} />
        </Row>
        <Row label="Order" hint="Direction of the sort above.">
          <Segmented label="Order" value={s.sort.asc ? "asc" : "desc"} options={{ asc: "Ascending", desc: "Descending" }} onChange={(o) => s.set({ sort: { ...s.sort, asc: o === "asc" } })} />
        </Row>
        <Row label="Folders first" hint="Above files, whatever the sort." control>
          <Switch checked={s.foldersFirst} onChange={(foldersFirst) => s.set({ foldersFirst })} />
        </Row>
        <Row label="Show hidden files" hint="⇧⌘. toggles this anywhere." control>
          <Switch checked={s.showHidden} onChange={(showHidden) => s.set({ showHidden })} />
        </Row>
        <Row label="Dates" hint="Relative ages or full timestamps.">
          <Segmented label="Dates" value={s.dateFormat} options={{ relative: "2h ago", absolute: "Full date" }} onChange={(dateFormat) => s.set({ dateFormat })} />
        </Row>
        <Row label="Size units" hint="Decimal matches Finder; binary uses KiB, MiB…">
          <Segmented label="Size units" value={s.sizeUnits} options={{ decimal: "Decimal", binary: "Binary" }} onChange={(sizeUnits) => s.set({ sizeUnits })} />
        </Row>
        <Row label="Git status badges" hint="Status letters in lists and icons." control>
          <Switch checked={s.gitBadges} onChange={(gitBadges) => s.set({ gitBadges })} />
        </Row>
        <Row label="Image thumbnails" hint="In the icon view." control>
          <Switch checked={s.thumbnails} onChange={(thumbnails) => s.set({ thumbnails })} />
        </Row>
        <Row label="Preview pane" hint="⇧⌘P toggles this anywhere." control>
          <Switch checked={s.previewOpen} onChange={(previewOpen) => s.set({ previewOpen })} />
        </Row>
      </Group>
      <Group title="List columns" keys={["columns", "columnWidths"]}>
        {COLUMN_IDS.map((id) => (
          <Row key={id} label={COLUMNS[id].label} control>
            <Switch checked={s.columns.includes(id)} onChange={() => s.set({ columns: toggleColumn(s.columns, id) })} />
          </Row>
        ))}
        <Note>Name is always shown. Drag column headers to reorder or resize them.</Note>
      </Group>
      <Group title="Actions" keys={["newTabFolder", "confirmTrash", "springLoad"]}>
        <Row label="New tabs open in" hint="The starting folder for ⌘T.">
          <Segmented label="New tabs open in" value={s.newTabFolder} options={{ current: "Current folder", home: "Home" }} onChange={(newTabFolder) => s.set({ newTabFolder })} />
        </Row>
        <Row label="Confirm before moving to Trash" hint="Trashing can always be undone with ⌘Z." control>
          <Switch checked={s.confirmTrash} onChange={(confirmTrash) => s.set({ confirmTrash })} />
        </Row>
        <Row label="Spring-loaded folders" hint="Holding a drag over a folder opens it after a moment. ⌥ copies and ⌘ moves." control>
          <Switch checked={s.springLoad} onChange={(springLoad) => s.set({ springLoad })} />
        </Row>
      </Group>
    </>
  );
}
