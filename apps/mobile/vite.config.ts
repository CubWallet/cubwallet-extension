import { defineConfig } from 'vite';
import path from 'node:path';

export default defineConfig({
  root: import.meta.dirname,
  base: './',
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: {
      '@lib': path.resolve(import.meta.dirname, '../../src/lib'),
    },
  },
  server: {
    port: 5190,
    host: '127.0.0.1',
    fs: { allow: [path.resolve(import.meta.dirname, '../..')] },
  },
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
  },
});
