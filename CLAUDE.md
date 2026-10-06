# Ponder

Developer-focused file manager for macOS. Tauri 2 + React 19 + TypeScript + Tailwind v4; Rust backend.

## Commands
- `npm run tauri dev` — run the app (Vite on :1420)
- `npm run check` — tsc, vitest, cargo fmt/clippy (-D warnings)/test. Must pass before committing.

## Layout
- `src-tauri/src/` — `fs.rs` (list/copy/move/trash/rename/read_text), `watch.rs` (per-pane notify watcher → `fs-change` event), `search.rs` (ignore walk + nucleo fuzzy names, then grep content; streamed over a Channel, generation-cancelled, 30s walk cache), `rank.rs` (type/depth/recency priors added to fuzzy scores), `git.rs` (git2 status rolled up to direct children), `macos.rs` (window glass, Quick Look panel, Share picker, Open With apps, `icon://` Finder icons, file pasteboard). `lib.rs` wires commands; blocking work goes through `blocking()`, AppKit main-thread work through `on_main()`.
- `src/lib/` — `api.ts` (typed invoke wrappers — the only place that calls `invoke`), `store.ts` (zustand, persisted UI state), `listing.ts` (current folder entries + git), `commands.ts` (single registry: keyboard, menu bar and context menus all derive from it), `keyboard.ts` (keydown → commands, list navigation, Quick Look key replay), `menu.ts` (native menu bar + context menus generated from `commands.ts`; blocks text-editing accelerators while a field has focus), `pointer.ts` (click/drag semantics), `dnd.ts` (native drag out, drops, drag-to-pin), `recents.ts` (folder visit frecency for the sidebar's Recent), `frecency.ts` (opened-path boost for search ranking).
- `src/components/` — UI. `Search.tsx` (one field: filters the folder via `store.filter`, streams subfolder/content hits below), `Settings.tsx` (modal `<dialog>` sheet + `useAppearance`), `Sidebar.tsx` (sortable sections via dnd-kit, stable Recents). Shared primitives in `ui.tsx`.

## Conventions
- Prefer existing crates/plugins over hand-written code (pty: tauri-plugin-pty, drag-out: tauri-plugin-drag, trash: `trash`).
- New user actions go in `commands.ts` with a shortcut, never as ad-hoc handlers.
- Styling: use theme tokens from `styles.css` (`bg-card`, `bg-chrome`, `bg-popover`, `text-muted`, `border-stroke`, `bg-accent-soft`…), not raw colors. The window is transparent glass (WindowServer blur in `macos.rs::enable_glass`); surfaces must stay translucent.
- Design goal is a fresh, modern dev tool — not a Finder clone.
- Errors from commands are strings; surface them with `attempt()` / `toast()`.

## Kanban
Agents: take a card, work only in the files your card names (plus minimal glue), keep `npm run check` green, commit on your branch.

### Done
- [native] Native menu bar from `commands.ts`, Share, Open With, arrow keys under Quick Look.
- [search] Unified smart search (in-place filter + ranked deep names + streamed content).
- [shell] Settings sheet, sidebar customization, stable frecency Recents.
- [review] UI/UX + code-quality pass over the above.

### Next
- Merge the two frecency stores (`recents.ts` visits in the zustand store, `frecency.ts` in its own localStorage key) into one visit log that serves both Recents (folders) and search boost (any path).
- Settings "Custom…" editor sets `editor` to "" until a name is typed; open-in-editor fails meanwhile. Validate or keep the last value.
- `api.unwatch` / `unwatch` command are unused (single "main" watcher is replaced per folder).

### Roadmap (dropped for now)
- ⌘K command palette (commands mode). Keep `commands.ts` as the single registry so it can return.
- Column view, tags, batch rename, archive preview, git actions (stage/diff), split panes, Linux/Windows.
