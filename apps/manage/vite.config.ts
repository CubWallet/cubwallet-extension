import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

const LOGOS = path.resolve(import.meta.dirname, '../../assets/logos');
const ICONS = path.resolve(import.meta.dirname, '../../static/asset-icons');
/** Extension manage page lives under dist/manage and can reuse the wallet copies. */
const EXTENSION_MANAGE = Boolean(process.env.MANAGE_OUT_DIR);

function servePng(dir: string, prefix: string): Plugin {
  return {
    name: `serve-${prefix}`,
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = new RegExp(`/${prefix}/([a-z0-9._-]+\\.png)$`, 'i').exec((req.url ?? '').split('?')[0] ?? '');
        if (!m) return next();
        const f = path.join(dir, m[1]!);
        if (!fs.existsSync(f)) return next();
        res.setHeader('content-type', 'image/png');
        fs.createReadStream(f).pipe(res);
      });
    },
    generateBundle() {
      if (EXTENSION_MANAGE) return;
      for (const f of fs.readdirSync(dir)) {
        if (f.endsWith('.png')) this.emitFile({ type: 'asset', fileName: `${prefix}/${f}`, source: fs.readFileSync(path.join(dir, f)) });
      }
    },
  };
}

const outDir = process.env.MANAGE_OUT_DIR
  ? path.resolve(process.env.MANAGE_OUT_DIR)
  : path.resolve(import.meta.dirname, 'dist');

export default defineConfig({
  root: import.meta.dirname,
  base: process.env.MANAGE_BASE ?? '/manage/',
  plugins: [servePng(LOGOS, 'logos'), servePng(ICONS, 'asset-icons')],
  esbuild: { jsx: 'automatic' },
  define: {
    __MANAGE_LOGO_BASE__: JSON.stringify(EXTENSION_MANAGE ? '../whitelist/logos' : './logos'),
    __MANAGE_ICON_BASE__: JSON.stringify(EXTENSION_MANAGE ? '../asset-icons' : './asset-icons'),
  },
  server: { port: 5210, host: '127.0.0.1', fs: { allow: [path.resolve(import.meta.dirname, '../..')] } },
  preview: { port: 5211, host: '127.0.0.1' },
  build: { outDir, emptyOutDir: true, target: 'es2022', sourcemap: false },
});
