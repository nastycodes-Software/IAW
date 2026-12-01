import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, 'src');

/**
 * Extension pages (workspace side panel, options) and the background service
 * worker. Content scripts are built separately as classic IIFE bundles by
 * scripts/build.mjs because MV3 content scripts cannot be ES modules.
 */
export default defineConfig({
  root,
  base: '',
  publicDir: resolve(import.meta.dirname, 'public'),
  plugins: [react()],
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    target: 'chrome120',
    sourcemap: true,
    modulePreload: false,
    rollupOptions: {
      input: {
        workspace: resolve(root, 'workspace/index.html'),
        options: resolve(root, 'options/index.html'),
        background: resolve(root, 'background/index.ts'),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
});
