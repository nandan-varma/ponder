# Ponder

Developer-focused file manager for macOS. Tauri 2 + React 19 + TypeScript + Tailwind v4; Rust backend.

## Commands
- `npm run tauri dev` — run the app (Vite on :1420)
- `npm run check` — tsc, vitest, cargo fmt/clippy (-D warnings)/test. Must pass before committing.

## Layout
- `src-tauri/src/` — `fs.rs` (list/copy/move/trash/rename/read_text), `watch.rs` (per-pane notify watcher → `fs-change` event), `search.rs` (ignore walk + nucleo fuzzy, generation-cancelled), `git.rs` (git2 status rolled up to direct children), `macos.rs` (window glass, Quick Look panel, `icon://` Finder icons, file pasteboard). `lib.rs` wires commands; blocking work goes through `blocking()`, AppKit main-thread work through `on_main()`.
- `src/lib/` — `api.ts` (typed invoke wrappers — the only place that calls `invoke`), `store.ts` (zustand, persisted UI state), `listing.ts` (current folder entries + git), `commands.ts` (single registry: keyboard, ⌘K palette and context menus all derive from it), `keyboard.ts`, `pointer.ts` (click/drag semantics), `dnd.ts`, `menu.ts` (native context menus).
- `src/components/` — UI. Shared primitives in `ui.tsx`.

## Conventions
- Prefer existing crates/plugins over hand-written code (pty: tauri-plugin-pty, drag-out: tauri-plugin-drag, trash: `trash`).
- New user actions go in `commands.ts` with a shortcut, never as ad-hoc handlers.
- Styling: use theme tokens from `styles.css` (`bg-card`, `bg-chrome`, `bg-popover`, `text-muted`, `border-stroke`, `bg-accent-soft`…), not raw colors. The window is transparent glass (WindowServer blur in `macos.rs::enable_glass`); surfaces must stay translucent.
- Design goal is a fresh, modern dev tool — not a Finder clone.
- Errors from commands are strings; surface them with `attempt()` / `toast()`.
