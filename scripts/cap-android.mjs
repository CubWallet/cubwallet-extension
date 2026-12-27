#!/usr/bin/env node
/** 在 apps/android 下运行 Capacitor CLI，并复用仓库根目录的 node_modules。 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = path.join(root, 'apps/android');
const link = path.join(app, 'node_modules');
const target = path.join(root, 'node_modules');

if (!fs.existsSync(link)) {
  fs.symlinkSync(target, link, 'dir');
}

const args = process.argv.slice(2);
const r = spawnSync(process.execPath, [path.join(root, 'node_modules/@capacitor/cli/bin/capacitor'), ...args], {
  cwd: app,
  stdio: 'inherit',
  env: process.env,
});
process.exit(r.status ?? 1);
