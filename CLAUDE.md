# Ponder

Developer-focused file manager for macOS. Tauri 2 + React 19 + TypeScript + Tailwind v4; Rust backend.

## Commands
- `npm run tauri dev` — run the app (Vite on :1420)
- `npm run check` — cargo fmt/clippy (-D warnings)/test (which regenerates `src/lib/bindings`), then tsc, vitest, vite build. Must pass before committing.
- `src/lib/bindings/` — TypeScript types generated from the Rust IPC types by ts-rs; never edit by hand, and commit what `cargo test` writes. Change the Rust struct instead, then run `cargo test`; CI fails when the committed bindings are stale.
- `npm run release:check` — verifies package, Tauri, and Cargo versions match, and that the release notes state the minimum macOS.

## GitHub
- `.github/workflows/ci.yml` runs frontend checks on Linux for frontend changes.
- `.github/workflows/native.yml` runs Rust checks on macOS for native PRs, pushes to master, or manually, and `cargo deny check advisories` (`src-tauri/deny.toml`, macOS targets only).
- `.github/workflows/release.yml` (manual, on master: `gh workflow run release.yml`) tags `v<version>` and builds a signed universal macOS app into a draft GitHub release and submits the DMG for notarization without waiting. `.github/workflows/staple.yml` (manual, tag input) staples the accepted DMG; publish the draft after it. Signing requires the seven secrets documented in `README.md` (two sign updater archives; published releases are what `src/lib/update.ts` installs).
- Dependabot groups monthly npm, Cargo, and Actions updates.

## Layout
- `src-tauri/src/` — `fs.rs` (list/copy/move/trash/rename/read_text and cancellable copy), `archive.rs` (compress/extract via macOS `bsdtar`), `watch.rs` (one notify watcher for the current folder → `fs-change` event), `search.rs` (ignore walk + nucleo fuzzy names, then grep content; streamed over a Channel; one shared walk per root reused across keystrokes for 30s; generation-cancelled, `cancel_search` stops it), `rank.rs` (type/depth/recency priors added to fuzzy scores), `git.rs` (git2 status rolled up to direct children), `tags.rs` (Finder tags: read from the xattr, written via NSURL, found via `mdfind` for `ponder://tag/<name>` pseudo-folders), `macos.rs` (Finder Apple Events for Empty Trash/Get Info, window glass, Quick Look panel, Share picker, Open With apps, `icon://` Finder icons, file pasteboard). `lib.rs` wires commands; blocking work goes through `blocking()`, AppKit main-thread work through `on_main()`.
- `src/lib/` — `api.ts` (typed invoke wrappers — the only place that calls `invoke`), `store.ts` (zustand; `SETTINGS_KEYS` are user settings, the rest is session state in app storage), `settingsFile.ts` (settings ⇄ `~/.ponder/settings.json`, live-reloaded on edit), `listing.ts` (current folder entries + git), `commands.ts` (single registry: keyboard, menu bar and context menus all derive from it), `keyboard.ts` (keydown → commands, list navigation, Quick Look key replay), `menu.ts` (native menu bar + context menus generated from `commands.ts`; blocks text-editing accelerators while a field has focus), `pointer.ts` (click/drag semantics), `dnd.ts` (native drag out, drops, drag-to-pin), `visits.ts` (one visit log in the store: folder frecency for the sidebar's Recent, opened-file boost for search ranking).
- `src/components/` — UI. `Search.tsx` (one field: filters the folder and streams deep/content hits; structured filters and recent queries), `Settings.tsx` (the Settings tab: a tab at the `ponder://settings` pseudo-path), `BatchRename.tsx` (rename preview), `Sidebar.tsx` (sortable sections via dnd-kit, stable Recents). Shared primitives (incl. `Splitter`) in `ui.tsx`; appearance effects (density, `--ui-scale` font size) live in `src/lib/useAppearance.ts`.

## Conventions
- Prefer macOS facilities and existing crates/plugins over hand-written code (pty: tauri-plugin-pty, drag-out: tauri-plugin-drag, trash: NSFileManager, archives: `/usr/bin/tar`, syscalls: `libc`). The app is macOS-only; no non-macOS fallbacks.
- New user actions go in `commands.ts` with a shortcut, never as ad-hoc handlers.
- Styling: use theme tokens from `styles.css` (`bg-card`, `bg-chrome`, `bg-popover`, `text-muted`, `border-stroke`, `bg-accent-soft`…) and type tokens (`text-2xs`, `text-caption`…, scaled by `--ui-scale`), not raw colors or pixel sizes. The window is transparent glass (WindowServer blur in `macos.rs::enable_glass`); surfaces must stay translucent.
- Design goal is a fresh, modern dev tool — not a Finder clone.
- Errors from commands are strings; surface them with `attempt()` / `toast()`. `api.ts` logs every failed command; best-effort calls use `.catch(ignore("what"))`, never an empty catch. Logs (Rust `log::` + `src/lib/log.ts`) go to `~/Library/Logs/com.nandanvarma.ponder/Ponder.log`; render crashes hit `Crash.tsx`.
