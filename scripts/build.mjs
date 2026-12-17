// Builds the IAW extension into dist/.
//  1. extension pages + background service worker (ES modules)
//  2. content bootstrap (classic IIFE, injected on every page)
//  3. overlay UI (classic IIFE, injected on demand)
//  4. manifest, icons and bundled fonts
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { readFile, writeFile, mkdir, copyFile, readdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderIcons } from './icons.mjs';

// Keep in sync with src/ui/fonts.ts.
const FONT_FILES = [
  'instrument-sans-latin-400-normal',
  'instrument-sans-latin-500-normal',
  'instrument-sans-latin-600-normal',
  'bricolage-grotesque-latin-500-normal',
  'bricolage-grotesque-latin-600-normal',
  'jetbrains-mono-latin-400-normal',
  'jetbrains-mono-latin-500-normal',
  'instrument-serif-latin-400-italic',
];

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(rootDir, 'dist');
const watch = process.argv.includes('--watch');

const iife = (name, entry) => ({
  configFile: false,
  root: rootDir,
  publicDir: false,
  plugins: [react()],
  define: { 'process.env.NODE_ENV': JSON.stringify(watch ? 'development' : 'production') },
  build: {
    outDir: dist,
    emptyOutDir: false,
    target: 'chrome120',
    sourcemap: true,
    minify: !watch,
    watch: watch ? {} : null,
    lib: { entry: resolve(rootDir, entry), formats: ['iife'], name: `__iaw_${name}`, fileName: () => `${name}.js` },
  },
});

async function writeManifest() {
  const pkg = JSON.parse(await readFile(resolve(rootDir, 'package.json'), 'utf8'));
  const manifest = JSON.parse(await readFile(resolve(rootDir, 'src/manifest.json'), 'utf8'));
  manifest.version = pkg.version;
  await mkdir(dist, { recursive: true });
  await writeFile(resolve(dist, 'manifest.json'), JSON.stringify(manifest, null, 2));
  for (const locale of await readdir(resolve(rootDir, 'src/_locales'))) {
    await mkdir(resolve(dist, '_locales', locale), { recursive: true });
    await copyFile(resolve(rootDir, 'src/_locales', locale, 'messages.json'), resolve(dist, '_locales', locale, 'messages.json'));
  }
  await mkdir(resolve(dist, 'icons'), { recursive: true });
  for (const [size, png] of renderIcons([16, 32, 48, 128])) {
    await writeFile(resolve(dist, 'icons', `icon-${size}.png`), png);
  }
  await mkdir(resolve(dist, 'fonts'), { recursive: true });
  for (const file of FONT_FILES) {
    const family = file.replace(/-latin-.*$/, '');
    await copyFile(resolve(rootDir, 'node_modules/@fontsource', family, 'files', `${file}.woff2`), resolve(dist, 'fonts', `${file}.woff2`));
  }
}

await build({ configFile: resolve(rootDir, 'vite.config.ts'), build: { watch: watch ? {} : null, minify: !watch } });
await build(iife('content', 'src/content/index.ts'));
await build(iife('overlay', 'src/overlay/index.tsx'));
await writeManifest();
console.log(`IAW built → ${dist}`);
