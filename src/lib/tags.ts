import { api, type Tag } from "./api";
import { log } from "./log";

let labels: Promise<Tag[]> | undefined;

/** Finder's standard tags, fetched once and shared by the sidebar, path bar and menus. */
export function tagLabels(): Promise<Tag[]> {
  return (labels ??= api.tagLabels().catch((e: unknown) => {
    log.warn("tag labels", e);
    labels = undefined;
    return [];
  }));
}

/** A label color as CSS, from the theme's Finder palette; null for colorless tags. */
export const tagCss = (color: number) => (color ? `var(--color-tag-${color})` : null);
