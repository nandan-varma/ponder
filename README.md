<p align="center"><img src="assets/icon.png" width="128" alt=""></p>

<h1 align="center">Ponder</h1>

<p align="center">A fast, keyboard-first file manager for developers on macOS.</p>

## Features

- **Glass UI** — translucent window with tabs, list and icon views, and a preview pane with syntax highlighting.
- **Find anything** — fuzzy file search that respects `.gitignore`.
- **Git-aware** — branch chip and per-file status badges.
- **Native** — Quick Look (Space), real Finder icons, clipboard interop with Finder, drag files to and from any app, native context menus.
- **Built-in terminal** that follows the folder you're in.
- **Keyboard everything** — ⌘↑ up, ⌘[ ⌘] back/forward, ⌘⌫ trash, ⌘D duplicate, ⇧⌘N new folder, ⌥⌘C copy path, ⌘1/⌘2 views, ⇧⌘. hidden files.

## Development

Requires Node 20+, Rust stable and Xcode command-line tools.

```sh
npm install
npm run tauri dev     # run the app
npm run check         # typecheck, tests, fmt, clippy
npm run tauri build   # Ponder.app + .dmg in src-tauri/target/release/bundle
```
