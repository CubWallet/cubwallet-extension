// Copies the release build in dist/ to dist-firefox/ and swaps in the Firefox manifest.
// Run after `npm run build` (npm run build:firefox does both).
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { toFirefoxManifest } from './firefox-manifest.mjs';

const src = process.argv[2] || 'dist';
const out = process.argv[3] || 'dist-firefox';
const chrome = JSON.parse(readFileSync(`${src}/manifest.json`, 'utf8'));
rmSync(out, { recursive: true, force: true });
cpSync(src, out, { recursive: true });
writeFileSync(`${out}/manifest.json`, JSON.stringify(toFirefoxManifest(chrome), null, 2) + '\n');
console.log(`wrote ${out}/ (Firefox manifest)`);
