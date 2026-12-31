import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');

function copyDir(src: string, dest: string) {
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const from = path.join(src, name);
    const to = path.join(dest, name);
    if (fs.statSync(from).isDirectory()) copyDir(from, to);
    else fs.copyFileSync(from, to);
  }
}

/** 把扩展静态资源拷到 App 产物目录，供 chrome.runtime.getURL 使用。 */
function copyWalletAssets(): Plugin {
  return {
    name: 'copy-wallet-assets',
    closeBundle() {
      const out = path.resolve(import.meta.dirname, 'dist');
      fs.copyFileSync(path.join(ROOT, 'static/styles.css'), path.join(out, 'styles.css'));
      fs.copyFileSync(path.join(import.meta.dirname, 'src/mobile.css'), path.join(out, 'mobile.css'));
      copyDir(path.join(ROOT, 'static/icons'), path.join(out, 'icons'));
      copyDir(path.join(ROOT, 'static/asset-icons'), path.join(out, 'asset-icons'));
      copyDir(path.join(ROOT, 'static/brand'), path.join(out, 'brand'));
      copyDir(path.join(ROOT, 'assets/logos'), path.join(out, 'whitelist/logos'));
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0] ?? '';
        const map: Record<string, string> = {
          '/styles.css': path.join(ROOT, 'static/styles.css'),
          '/mobile.css': path.join(import.meta.dirname, 'src/mobile.css'),
        };
        if (map[url] && fs.existsSync(map[url]!)) {
          res.setHeader('content-type', 'text/css');
          fs.createReadStream(map[url]!).pipe(res);
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [copyWalletAssets()],
  esbuild: { jsx: 'automatic' },
  define: {
    __LAVAMOAT__: 'true',
    __SMOKE__: 'false',
  },
  resolve: {
    alias: {
      '@noble/hashes/sha2.js': path.join(ROOT, 'node_modules/@noble/hashes/sha2.js'),
    },
  },
  server: { port: 5300, host: '127.0.0.1', fs: { allow: [ROOT] } },
  preview: { port: 5301, host: '127.0.0.1' },
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    assetsInlineLimit: 0,
  },
});
