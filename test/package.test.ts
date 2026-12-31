import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// @ts-ignore plain ESM packaging script, no type declarations
import {
  formatSha256Sums,
  releaseZipNames,
  resolveReleaseVersion,
  sha256File,
} from '../scripts/package.mjs';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('release packaging names (MetaMask-style)', () => {
  it('builds chrome / firefox zip names from the version', () => {
    expect(releaseZipNames('0.103.0')).toEqual({
      chrome: 'cubwallet-chrome-0.103.0.zip',
      firefox: 'cubwallet-firefox-0.103.0.zip',
    });
  });

  it('reads version from package.json and requires dist/manifest.json to match', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cubwallet-pkg-'));
    const pkg = join(dir, 'package.json');
    const manifest = join(dir, 'manifest.json');
    writeFileSync(pkg, JSON.stringify({ version: '0.103.0' }));
    writeFileSync(manifest, JSON.stringify({ version: '0.103.0' }));
    expect(resolveReleaseVersion({ packageJsonPath: pkg, distManifestPath: manifest })).toBe('0.103.0');

    writeFileSync(manifest, JSON.stringify({ version: '0.64.0' }));
    expect(() => resolveReleaseVersion({ packageJsonPath: pkg, distManifestPath: manifest })).toThrow(
      /version mismatch/,
    );
  });

  it('formats SHA256SUMS like sha256sum text mode', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cubwallet-sum-'));
    const file = join(dir, 'cubwallet-chrome-0.103.0.zip');
    writeFileSync(file, 'zip-bytes');
    const hash = sha256File(file);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    const sums = formatSha256Sums([{ hash, name: 'cubwallet-chrome-0.103.0.zip' }]);
    expect(sums).toBe(`${hash}  cubwallet-chrome-0.103.0.zip\n`);
  });

  it('package script and current docs use versioned zip names and SHA256SUMS', () => {
    const script = read('scripts/package.mjs');
    expect(script).toContain('cubwallet-chrome-${version}.zip');
    expect(script).toContain('cubwallet-firefox-${version}.zip');
    expect(script).toContain('SHA256SUMS');
    expect(script).not.toContain('cubwallet-extension.zip');
    expect(script).not.toContain('cubwallet-extension-firefox.zip');

    for (const f of ['README.md', 'README.en.md', 'examples/dapp-test/README.md']) {
      const s = read(f);
      expect(s, f).not.toContain('cubwallet-extension.zip');
      expect(s, f).not.toContain('cubwallet-extension-firefox.zip');
    }
    expect(read('README.md')).toContain('cubwallet-chrome-<版本号>.zip');
    expect(read('README.md')).toContain('cubwallet-firefox-<版本号>.zip');
    expect(read('README.md')).toContain('SHA256SUMS');
    expect(read('README.en.md')).toContain('cubwallet-chrome-<version>.zip');
    expect(read('README.en.md')).toContain('cubwallet-firefox-<version>.zip');
    expect(read('README.en.md')).toContain('SHA256SUMS');
  });
});
