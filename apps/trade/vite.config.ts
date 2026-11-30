import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

const LOGOS = path.resolve(import.meta.dirname, '../../assets/logos');

/** Serve / emit the wallet's whitelist logos under <base>logos/ (single source of truth: assets/logos). */
function whitelistLogos(): Plugin {
  return {
    name: 'whitelist-logos',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /\/logos\/([a-z0-9._-]+\.png)$/i.exec((req.url ?? '').split('?')[0] ?? '');
        if (!m) return next();
        const f = path.join(LOGOS, m[1]!);
        if (!fs.existsSync(f)) return next();
        res.setHeader('content-type', 'image/png');
        fs.createReadStream(f).pipe(res);
      });
    },
    generateBundle() {
      for (const f of fs.readdirSync(LOGOS)) {
        if (f.endsWith('.png')) this.emitFile({ type: 'asset', fileName: `logos/${f}`, source: fs.readFileSync(path.join(LOGOS, f)) });
      }
    },
  };
}

export default defineConfig({
  root: import.meta.dirname,
  base: process.env.TRADE_BASE ?? '/bts-wallet/trade/',
  plugins: [whitelistLogos()],
  esbuild: { jsx: 'automatic' },
  server: { port: 5180, host: '127.0.0.1', fs: { allow: [path.resolve(import.meta.dirname, '../..')] } },
  preview: { port: 5181, host: '127.0.0.1' },
  build: { outDir: path.resolve(import.meta.dirname, 'dist'), emptyOutDir: true, target: 'es2022', sourcemap: false },
});
