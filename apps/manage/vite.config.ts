import { defineConfig } from 'vite';
import path from 'node:path';

export default defineConfig({
  root: import.meta.dirname,
  base: process.env.MANAGE_BASE ?? '/manage/',
  esbuild: { jsx: 'automatic' },
  server: { port: 5210, host: '127.0.0.1', fs: { allow: [path.resolve(import.meta.dirname, '../..')] } },
  preview: { port: 5211, host: '127.0.0.1' },
  build: { outDir: path.resolve(import.meta.dirname, 'dist'), emptyOutDir: true, target: 'es2022', sourcemap: false },
});
