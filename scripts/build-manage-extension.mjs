#!/usr/bin/env node
/** Typecheck and build the manage app into an extension output directory (dist/manage or dist-smoke/manage). */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outRoot = path.resolve(root, process.argv[2] || 'dist');
const manageOut = path.join(outRoot, 'manage');
const env = { ...process.env, MANAGE_BASE: './', MANAGE_OUT_DIR: manageOut };

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: root, env, stdio: 'inherit' });
  if (r.status) process.exit(r.status ?? 1);
}

run('npx', ['tsc', '--noEmit', '-p', 'apps/manage/tsconfig.json']);
run('npx', ['vite', 'build', '--config', 'apps/manage/vite.config.ts']);

const index = path.join(manageOut, 'index.html');
if (!existsSync(index)) {
  console.error(`missing ${index}`);
  process.exit(1);
}
console.log(`wrote ${manageOut}/ (extension manage page)`);
