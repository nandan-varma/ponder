import { basename } from "../../lib/path";
import type { SectionId } from "../../lib/store";
import { SECTIONS } from "../Sidebar";
import { Button } from "../ui";
import { Group, Reset, Row, Switch, Title, useSettings } from "./ui";

export function SidebarPage() {
  const s = useSettings();
  const toggle = (id: SectionId) =>
    s.set({ hiddenSections: s.hiddenSections.includes(id) ? s.hiddenSections.filter((x) => x !== id) : [...s.hiddenSections, id] });
  return (
    <>
      <Title title="Sidebar" description="What appears beside your files. Drag sections to reorder them." />
      <Group title="Sections" keys={["hiddenSections"]}>
        {(Object.keys(SECTIONS) as SectionId[]).map((id) => (
          <Row key={id} label={SECTIONS[id]} control>
            <Switch checked={!s.hiddenSections.includes(id)} onChange={() => toggle(id)} />
          </Row>
        ))}
      </Group>
      {s.pinned.length > 0 && (
        <Group title="Pinned" action={<Reset label="Unpin all" onClick={() => s.set({ pinned: [] })} />}>
          {s.pinned.map((p) => (
            <Row key={p} label={basename(p) || p} hint={p}>
              <Button onClick={() => s.set({ pinned: s.pinned.filter((x) => x !== p) })}>Unpin</Button>
            </Row>
          ))}
        </Group>
      )}
      {s.hiddenPlaces.length > 0 && (
        <Group title="Hidden places" action={<Reset label="Show all" onClick={() => s.set({ hiddenPlaces: [] })} />}>
          {s.hiddenPlaces.map((p) => (
            <Row key={p} label={basename(p) || p} hint={p}>
              <Button onClick={() => s.set({ hiddenPlaces: s.hiddenPlaces.filter((x) => x !== p) })}>Show</Button>
            </Row>
          ))}
        </Group>
      )}
    </>
  );
}
