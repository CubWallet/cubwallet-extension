#!/usr/bin/env node
/** Typecheck and build the manage web app. Does not use root package.json scripts. */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env, MANAGE_BASE: process.env.MANAGE_BASE ?? '/manage/' };

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: root, env, stdio: 'inherit' });
  if (r.status) process.exit(r.status ?? 1);
}

run('npx', ['tsc', '--noEmit', '-p', 'apps/manage/tsconfig.json']);
run('npx', ['vite', 'build', '--config', 'apps/manage/vite.config.ts']);
