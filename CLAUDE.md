# Ponder

Developer-focused file manager for macOS. Tauri 2 + React 19 + TypeScript + Tailwind v4; Rust backend.

## Commands
- `npm run tauri dev` — run the app (Vite on :1420)
- `npm run check` — tsc, vitest, cargo fmt/clippy (-D warnings)/test. Must pass before committing.
- `npm run release:check` — verifies package, Tauri, Cargo, and optional `GITHUB_REF_NAME` versions match.

## GitHub
- `.github/workflows/ci.yml` runs frontend checks on Linux for frontend changes.
- `.github/workflows/native.yml` runs Rust checks on macOS for native PRs or manually.
- `.github/workflows/release.yml` checks a version tag and builds a signed, notarized universal macOS app into a draft GitHub release. Signing requires the five secrets documented in `README.md`.
- Dependabot groups monthly npm, Cargo, and Actions updates.
- This checkout currently has no GitHub remote. The local `gh` token is invalid, `.git` is read-only in the sandbox, and npm/Cargo registries are unreachable, so publishing and rebuilding must resume when those environment conditions change.

## Layout
- `src-tauri/src/` — `fs.rs` (list/copy/move/trash/rename/read_text and cancellable copy), `archive.rs` (ZIP create/extract), `watch.rs` (per-pane notify watcher → `fs-change` event), `search.rs` (ignore walk + nucleo fuzzy names, then grep content; streamed over a Channel, generation-cancelled, 30s walk cache), `rank.rs` (type/depth/recency priors added to fuzzy scores), `git.rs` (git2 status rolled up to direct children), `macos.rs` (window glass, Quick Look panel, Share picker, Open With apps, `icon://` Finder icons, file pasteboard). `lib.rs` wires commands; blocking work goes through `blocking()`, AppKit main-thread work through `on_main()`.
- `src/lib/` — `api.ts` (typed invoke wrappers — the only place that calls `invoke`), `store.ts` (zustand, persisted UI state), `listing.ts` (current folder entries + git), `commands.ts` (single registry: keyboard, menu bar and context menus all derive from it), `keyboard.ts` (keydown → commands, list navigation, Quick Look key replay), `menu.ts` (native menu bar + context menus generated from `commands.ts`; blocks text-editing accelerators while a field has focus), `pointer.ts` (click/drag semantics), `dnd.ts` (native drag out, drops, drag-to-pin), `visits.ts` (one visit log in the store: folder frecency for the sidebar's Recent, opened-file boost for search ranking).
- `src/components/` — UI. `Search.tsx` (one field: filters the folder and streams deep/content hits; structured filters and recent queries), `Settings.tsx` (full-window sectioned preferences), `BatchRename.tsx` (rename preview), `Sidebar.tsx` (sortable sections via dnd-kit, stable Recents). Shared primitives in `ui.tsx`; appearance effects live in `src/lib/useAppearance.ts`.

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
- [front] Lazy terminal chunk, coalesced persisted-store writes, toasted command rejections, navigate-away guards on async selects.
- [perf] Merged frecency stores into `visits.ts`; parallel listing stat, search walk and grep; coalesced reloads; bounded icon cache.
- [navigation] Resizable list columns, terminal tabs, git actions, rich preview, tab management.
- [files] Undo/redo and name conflict resolution for file operations.
- [search] `ext:`, `kind:`, `size:`, and `modified:` filters; recent queries.
- [settings] Full-window preferences with sections for appearance, files, sidebar, and developer tools.
- [pending commit] Copy progress/cancel, grid marquee selection, spring-open folders, ZIP create/extract, and batch rename are implemented in the working tree. A safety pass made moves and renames exclusive, retained partial-transfer undo records, kept failed undo steps retryable, and restored APFS clonefile copies. Search results and grid cells gained keyboard/assistive access. The current sandbox disallows writes to `.git`, so these changes have not been committed.

### Next

### Roadmap
- Hands-on validation of the new file operations and Settings UI in the macOS app. The current sandbox disallows binding Vite's local port (`EPERM`). Frontend checks pass; the last Rust check is blocked by uncached crates and unavailable crates.io DNS in this sandbox.
- Column view, tags, split panes, Linux/Windows.
