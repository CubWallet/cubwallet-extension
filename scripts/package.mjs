// Zips the release builds (no smoke hook), files at zip root:
//   dist/          -> release/cubwallet-extension.zip          (Chrome / Edge / Brave)
//   dist-firefox/  -> release/cubwallet-extension-firefox.zip  (Firefox; regenerated from dist/ here)
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
const bg = readFileSync('dist/background.js', 'utf8');
if (bg.includes('debugImportUnchecked')) throw new Error('refusing to package a smoke-test build');
execFileSync('node', ['scripts/build-firefox.mjs', 'dist', 'dist-firefox'], { stdio: 'inherit' });
mkdirSync('release', { recursive: true });
const py = `
import os, zipfile
for src, out in (('dist', 'release/cubwallet-extension.zip'), ('dist-firefox', 'release/cubwallet-extension-firefox.zip')):
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        for root, dirs, files in os.walk(src):
            dirs.sort()
            for f in sorted(files):
                p = os.path.join(root, f)
                z.write(p, os.path.relpath(p, src))
    print('wrote', out)
`;
execFileSync('python3', ['-c', py], { stdio: 'inherit' });
