import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const packageVersion = JSON.parse(read("package.json")).version;
const tauriVersion = JSON.parse(read("src-tauri/tauri.conf.json")).version;
const cargoVersion = /^version\s*=\s*"([^"]+)"/m.exec(read("src-tauri/Cargo.toml"))?.[1];
const versions = [packageVersion, tauriVersion, cargoVersion];
if (versions.some((version) => version !== packageVersion)) {
  throw new Error(`Version mismatch: package=${packageVersion}, Tauri=${tauriVersion}, Cargo=${cargoVersion}`);
}
const minimumMacOS = JSON.parse(read("src-tauri/tauri.conf.json")).bundle.macOS.minimumSystemVersion;
if (!read(".github/workflows/release.yml").includes(`macOS ${minimumMacOS} or later`)) {
  throw new Error(`release.yml release notes must say "macOS ${minimumMacOS} or later"`);
}
const tag = process.env.GITHUB_REF_NAME;
if (tag && tag !== `v${packageVersion}`) {
  throw new Error(`Tag ${tag} does not match v${packageVersion}`);
}
console.log(`Release version verified: ${packageVersion}`);
