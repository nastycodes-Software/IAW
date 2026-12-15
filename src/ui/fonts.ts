/**
 * nasty.codes type system, bundled with the extension (dist/fonts, copied by
 * scripts/build.mjs from @fontsource – keep both lists in sync). Families are registered under IAW-only
 * names through the FontFace API so they never collide with a page's own fonts
 * and also apply inside the overlay's shadow root, where @font-face rules are
 * ignored.
 */
const FACES: [family: string, file: string, weight: string, style?: string][] = [
  ['IAW Sans', 'instrument-sans-latin-400-normal', '400'],
  ['IAW Sans', 'instrument-sans-latin-500-normal', '500'],
  ['IAW Sans', 'instrument-sans-latin-600-normal', '600'],
  ['IAW Display', 'bricolage-grotesque-latin-500-normal', '500'],
  ['IAW Display', 'bricolage-grotesque-latin-600-normal', '600'],
  ['IAW Mono', 'jetbrains-mono-latin-400-normal', '400'],
  ['IAW Mono', 'jetbrains-mono-latin-500-normal', '500'],
  ['IAW Serif', 'instrument-serif-latin-400-italic', '400', 'italic'],
];

let loaded = false;

export function loadFonts() {
  if (loaded || typeof FontFace === 'undefined' || !globalThis.chrome?.runtime?.getURL) return;
  loaded = true;
  for (const [family, file, weight, style = 'normal'] of FACES) {
    const face = new FontFace(family, `url("${chrome.runtime.getURL(`fonts/${file}.woff2`)}") format("woff2")`, { weight, style, display: 'swap' });
    document.fonts.add(face);
    face.load().catch(() => undefined);
  }
}
