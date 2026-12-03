import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('v0.18.0: docs, test dApp, simplified confirmation', () => {
  it('manifest and package version are semver; extension key unchanged', () => {
    const m = JSON.parse(read('static/manifest.json'));
    const pkg = JSON.parse(read('package.json'));
    expect(m.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.version).toBe(m.version);
    expect(m.name).toBe('CubWallet · 小熊钱包');
    expect(m.key).toMatch(/^MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAuKqNqsA9xLZgjkR4/);
  });

  it('ships developer docs and typings', () => {
    expect(read('docs/zh/api.md')).toContain('bts_signAndBroadcast');
    expect(read('docs/en/api.md')).toContain('bts_signAndBroadcast');
    expect(read('docs/typings/bitshares-provider.d.ts')).toContain('interface CubWalletProvider');
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.scripts['docs:build']).toBe('node scripts/build-docs.mjs');
  });

  it('has a simplified confirmation summary card', () => {
    expect(read('src/ui/confirm-card.tsx')).toContain('ConfirmSummaryCard');
    expect(read('src/lib/confirm-visual.ts')).toContain('export function confirmVisual');
    expect(read('src/ui/approval.tsx')).toContain('ConfirmSummaryCard');
  });

  it('origin bar shows the origin string and does not fetch a remote favicon', () => {
    const src = read('src/ui/confirm-card.tsx');
    expect(src).toMatch(/className="origin"[^>]*data-testid="origin"/);
    expect(src).not.toMatch(/favicon\.ico/);
  });
});
