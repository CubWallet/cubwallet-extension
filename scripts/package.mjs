// Zips dist/ (release build, no smoke hook) into release/cubwallet-extension.zip (files at zip root).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
const bg = readFileSync('dist/background.js', 'utf8');
if (bg.includes('debugImportUnchecked')) throw new Error('refusing to package a smoke-test build');
mkdirSync('release', { recursive: true });
const py = `
import os, zipfile
out = 'release/cubwallet-extension.zip'
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for root, _, files in os.walk('dist'):
        for f in sorted(files):
            p = os.path.join(root, f)
            z.write(p, os.path.relpath(p, 'dist'))
print('wrote', out)
`;
execFileSync('python3', ['-c', py], { stdio: 'inherit' });
