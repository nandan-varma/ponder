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

Runs on macOS 13.3 or later. Building requires Node 24, Rust (pinned in `rust-toolchain.toml`) and Xcode command-line tools.

```sh
npm ci
npm run tauri dev     # run the app
npm run check         # typecheck, tests, vite build, fmt, clippy, Rust tests
npm run tauri build   # Ponder.app + .dmg in src-tauri/target/release/bundle
```

## Install

Download the macOS DMG from a published release, open it, and drag **Ponder** to **Applications**. Launch it from Applications. The first-run guide explains navigation and macOS file access. macOS may ask for access when you open protected folders; allow access to use those locations. Full Disk Access is optional and available from **Settings → Access & help**. If a folder remains blocked after changing access, use **Try again** in the folder view.

Local `npm run tauri build` output is for development and is not signed or notarized. Tagged release builds use the signing and notarization workflow below.

## CI and releases

- Frontend typecheck, tests, and build run on a Linux runner for changes to frontend files. Superseded runs are cancelled.
- Native Rust checks run on a macOS runner for pull requests and pushes to `master` that change `src-tauri/` or `rust-toolchain.toml`, or when started manually.
- Pushing a matching version tag (for example `v0.0.1`) runs the full checks and builds one signed, notarized universal macOS app. The workflow creates a **draft** GitHub release with the app and DMG; review it before publishing. Run `npm run release:check` before tagging.
- npm and Cargo caches reduce repeated installs. Dependabot groups routine updates into monthly pull requests to keep CI usage modest.

For a signed release, configure these repository Actions secrets: `APPLE_CERTIFICATE` (base64-encoded Developer ID Application `.p12`), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_API_ISSUER`, `APPLE_API_KEY` (key ID), and `APPLE_API_KEY_P8` (contents of the matching App Store Connect `.p8`). The release workflow writes the `.p8` into the runner's temporary directory and removes it with the runner. No signing credentials are stored in the repository.

## License

[AGPL-3.0](LICENSE).
