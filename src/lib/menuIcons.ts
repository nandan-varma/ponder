import { log } from "./log";

/** muda draws menu icons 18pt tall; 2× for Retina. */
const PX = 36;

/** A tag's color as CSS and the ink used for a colorless tag's ring, both from the theme. */
function palette(color: number) {
  const style = getComputedStyle(document.documentElement);
  const css = color ? style.getPropertyValue(`--color-tag-${color}`).trim() : "";
  return { css, ink: style.getPropertyValue("--menu-ink").trim() };
}

const dots = new Map<string, Promise<Uint8Array | undefined>>();
const drawn = new Map<string, Uint8Array>();

/**
 * A tag's color dot for menus, like Finder's: filled in the label color, a ring when
 * colorless, with a check when the selection has the tag.
 *
 * AppKit hides menu item images by default on macOS 27; `macos.rs::show_menu_images`
 * opts whatever lands on a menu back in.
 */
export function tagGlyph(color: number, on: boolean): Promise<Uint8Array | undefined> {
  const { css, ink } = palette(color);
  const key = `${css || ink}:${on}`;
  let png = dots.get(key);
  if (!png) {
    const fill = css || "none";
    const check = on ? `<path d="M11 18.5l4.5 4.5 9-10" fill="none" stroke="${css ? "white" : ink}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>` : "";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PX}" height="${PX}" viewBox="0 0 36 36"><circle cx="18" cy="18" r="${css ? 11 : 10}" fill="${fill}" stroke="${css ? "none" : ink}" stroke-width="2.5"/>${check}</svg>`;
    png = rasterize(svg);
    dots.set(key, png);
    void png.then((bytes) => bytes && drawn.set(key, bytes));
  }
  return png;
}

/** The dot if it has already been drawn: menus that must open at once use this and fall back to text. */
export function tagGlyphNow(color: number, on: boolean): Uint8Array | undefined {
  const { css, ink } = palette(color);
  return drawn.get(`${css || ink}:${on}`);
}

async function rasterize(svg: string): Promise<Uint8Array | undefined> {
  try {
    const img = new Image(PX, PX);
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await img.decode();
    const canvas = new OffscreenCanvas(PX, PX);
    canvas.getContext("2d")!.drawImage(img, 0, 0, PX, PX);
    return new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
  } catch (e) {
    log.warn("menu glyph", e);
  }
}
