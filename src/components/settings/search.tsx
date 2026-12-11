import { useStore } from "../../lib/store";
import { Button } from "../ui";
import { Group, Note, Row, Switch, Title, useSettings } from "./ui";

export function SearchPage() {
  const s = useSettings();
  const recent = useStore((st) => st.recentSearches.length);
  return (
    <>
      <Title title="Search" description="What ⌘F looks through beyond the current folder." />
      <Group title="Results" keys={["searchContents", "showHidden"]}>
        <Row label="Search file contents" hint="Queries of three or more characters also match text inside files." control>
          <Switch checked={s.searchContents} onChange={(searchContents) => s.set({ searchContents })} />
        </Row>
        <Row label="Include hidden files" hint="Follows Show hidden files in Files." control>
          <Switch checked={s.showHidden} onChange={(showHidden) => s.set({ showHidden })} />
        </Row>
        <Row label="Recent searches" hint={recent ? `${recent} remembered` : "None yet"}>
          <Button disabled={!recent} onClick={() => s.set({ recentSearches: [] })}>Clear</Button>
        </Row>
      </Group>
      <Note>Filter with ext:ts, kind:image, size:&gt;10mb or modified:&lt;7d. Folders in .gitignore, node_modules and build output are skipped.</Note>
    </>
  );
}
