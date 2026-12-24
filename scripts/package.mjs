// Zips the release builds (no smoke hook), files at zip root:
//   dist/          -> release/cubwallet-chrome-${version}.zip
//   dist-firefox/  -> release/cubwallet-firefox-${version}.zip
//   also writes release/SHA256SUMS (sha256sum text format, bare filenames)
// Version comes from package.json and must match dist/manifest.json
// (and dist-firefox/manifest.json after the Firefox rebuild).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION_RE = /^[0-9]+(\.[0-9]+){0,3}$/;

/** @param {string} path */
function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * Chrome / Firefox zip basenames for a release version.
 * @param {string} version
 */
export function releaseZipNames(version) {
  return {
    chrome: `cubwallet-chrome-${version}.zip`,
    firefox: `cubwallet-firefox-${version}.zip`,
  };
}

/**
 * Read the release version from package.json. If a built manifest is present,
 * its version must match. package.json is the source of truth.
 * @param {{ packageJsonPath?: string, distManifestPath?: string }} [opts]
 */
export function resolveReleaseVersion({
  packageJsonPath = 'package.json',
  distManifestPath = 'dist/manifest.json',
} = {}) {
  const pkgVersion = readJson(packageJsonPath).version;
  if (typeof pkgVersion !== 'string' || !VERSION_RE.test(pkgVersion)) {
    throw new Error(`invalid package.json version: ${pkgVersion}`);
  }
  if (existsSync(distManifestPath)) {
    const distVersion = readJson(distManifestPath).version;
    if (distVersion !== pkgVersion) {
      throw new Error(
        `version mismatch: ${packageJsonPath} is ${pkgVersion}, ${distManifestPath} is ${distVersion}`,
      );
    }
  }
  return pkgVersion;
}

/** @param {string} path */
export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/**
 * GNU sha256sum text format: `<64 lowercase hex>  <filename>\n`
 * @param {{ hash: string, name: string }[]} entries
 */
export function formatSha256Sums(entries) {
  return entries.map(({ hash, name }) => `${hash}  ${name}\n`).join('');
}

/**
 * Zip a directory so files sit at the zip root (same layout as the previous script).
 * @param {string} src
 * @param {string} out
 */
function zipDir(src, out) {
  const py = `
import os, zipfile, sys
src, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for root, dirs, files in os.walk(src):
        dirs.sort()
        for f in sorted(files):
            p = os.path.join(root, f)
            z.write(p, os.path.relpath(p, src))
print('wrote', out)
`;
  execFileSync('python3', ['-c', py, src, out], { stdio: 'inherit' });
}

export function packageRelease() {
  const bg = readFileSync('dist/background.js', 'utf8');
  if (bg.includes('debugImportUnchecked')) throw new Error('refusing to package a smoke-test build');

  const version = resolveReleaseVersion();
  const names = releaseZipNames(version);

  execFileSync('node', ['scripts/build-firefox.mjs', 'dist', 'dist-firefox'], { stdio: 'inherit' });

  const firefoxVersion = readJson('dist-firefox/manifest.json').version;
  if (firefoxVersion !== version) {
    throw new Error(
      `version mismatch: package.json is ${version}, dist-firefox/manifest.json is ${firefoxVersion}`,
    );
  }

  mkdirSync('release', { recursive: true });

  const chromeZip = join('release', names.chrome);
  const firefoxZip = join('release', names.firefox);
  zipDir('dist', chromeZip);
  zipDir('dist-firefox', firefoxZip);

  const hashed = [chromeZip, firefoxZip];
  const dappTest = join('release', 'dapp-test.zip');
  if (existsSync(dappTest)) hashed.push(dappTest);

  const sums = formatSha256Sums(
    hashed.map((path) => ({ hash: sha256File(path), name: basename(path) })),
  );
  writeFileSync(join('release', 'SHA256SUMS'), sums);
  console.log('wrote release/SHA256SUMS');
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : '';
if (invoked === fileURLToPath(import.meta.url)) packageRelease();
