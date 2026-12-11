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

Ponder runs on Apple Silicon Macs with macOS 13.3 or later. Download the DMG from the [latest release](https://github.com/nandan-varma/ponder/releases/latest), open it, and drag **Ponder** to **Applications**. The first-run guide asks you to turn Ponder on under **System Settings → Privacy & Security → Full Disk Access** once; after that macOS stops asking about Desktop, Documents, Downloads, drives and other folders, and the grant survives updates. The status is also shown in **Settings → Access & help**. Updates install from **Ponder → Check for Updates…**.

Local `npm run tauri build` output is ad-hoc signed, and macOS forgets privacy grants whenever an ad-hoc signature changes, so every rebuild asks for folder access again. To keep grants across local builds, sign with a stable identity: `APPLE_SIGNING_IDENTITY="Developer ID Application: …" npm run tauri build -- --bundles app`. Tagged release builds use the signing and notarization workflow below.

## CI and releases

- Frontend typecheck, tests, and build run on a Linux runner for changes to frontend files. Superseded runs are cancelled.
- Native Rust checks run on a macOS runner for pull requests and pushes to `master` that change `src-tauri/` or `rust-toolchain.toml`, or when started manually.
- `cargo deny check advisories` runs when `Cargo.lock` changes and weekly, since advisories are published independently of commits.
- `gh workflow run release.yml` on `master` (run `npm run release:check` first) tags the commit `v<package.json version>` (it refuses an existing tag). It runs the frontend and native checks in parallel with one signed Apple Silicon build, which Tauri notarizes and staples with the App Store Connect key; the DMG, updater archive and `latest.json` go to a draft release that is published automatically once every job has passed. A release takes about 6 minutes plus Apple's notarization queue, with no manual steps. Releases start from `master` so their Rust cache carries over to the next release.
- npm and Cargo caches reduce repeated installs. Dependabot groups routine updates into monthly pull requests.

For a signed release, configure these repository Actions secrets: `APPLE_CERTIFICATE` (base64-encoded Developer ID Application `.p12`), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_API_ISSUER`, `APPLE_API_KEY` (key ID), and `APPLE_API_KEY_P8` (contents of the matching App Store Connect `.p8`). Updates: `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` sign the updater archive; the public key is in `tauri.conf.json`. Installed copies check `releases/latest/download/latest.json` at launch and from **Ponder → Check for Updates…**, so a release reaches users once the workflow publishes it. The release workflow writes the `.p8` into the runner's temporary directory and removes it with the runner. No signing credentials are stored in the repository.

## License

[AGPL-3.0](LICENSE).
