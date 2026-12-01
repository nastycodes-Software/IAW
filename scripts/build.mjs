// Builds the IAW extension into dist/.
//  1. extension pages + background service worker (ES modules)
//  2. content bootstrap (classic IIFE, injected on every page)
//  3. overlay UI (classic IIFE, injected on demand)
//  4. manifest + icons
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderIcons } from './icons.mjs';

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
  await mkdir(resolve(dist, 'icons'), { recursive: true });
  for (const [size, png] of renderIcons([16, 32, 48, 128])) {
    await writeFile(resolve(dist, 'icons', `icon-${size}.png`), png);
  }
}

await build({ configFile: resolve(rootDir, 'vite.config.ts'), build: { watch: watch ? {} : null, minify: !watch } });
await build(iife('content', 'src/content/index.ts'));
await build(iife('overlay', 'src/overlay/index.tsx'));
await writeManifest();
console.log(`IAW built → ${dist}`);
