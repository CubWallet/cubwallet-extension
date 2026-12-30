import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const PAGES = [
  'index', 'quickstart', 'detect', 'api', 'events', 'operations',
  'errors', 'security', 'networks', 'best-practices', 'typescript', 'faq',
] as const;

describe('developer docs and dApp test page', () => {
  beforeAll(() => {
    execFileSync('node', ['scripts/build-docs.mjs'], { cwd: root, stdio: 'pipe' });
  });

  it('builds 12 zh pages and 12 en pages plus typings', () => {
    for (const slug of PAGES) {
      const file = slug === 'index' ? 'index.html' : `${slug}.html`;
      expect(existsSync(join(root, 'docs-dist', file)), file).toBe(true);
      expect(existsSync(join(root, 'docs-dist/en', file)), `en/${file}`).toBe(true);
    }
    expect(existsSync(join(root, 'docs-dist/bitshares-provider.d.ts'))).toBe(true);
    expect(existsSync(join(root, 'docs-dist/logo.png'))).toBe(true);
    expect(existsSync(join(root, 'docs-dist/assets/docs.css'))).toBe(true);
  });

  it('documents only the RPC methods and events that exist in source', () => {
    const inpage = read('src/content/inpage.ts');
    expect(inpage).toMatch(/isCubWallet: true/);
    expect(inpage).toMatch(/isBtsWallet: true/);
    expect(inpage).toMatch(/bitshares#initialized/);

    const bg = read('src/background/index.ts');
    for (const m of ['bts_chainId', 'bts_accounts', 'bts_requestAccounts', 'bts_signTransaction', 'bts_signActiveTransaction', 'bts_signAndBroadcast', 'bts_signMessage']) {
      expect(bg).toContain(`'${m}'`);
    }
    expect(bg).toMatch(/event: 'lock'/);
    expect(bg).toMatch(/event: 'unlock'/);
    expect(bg).toMatch(/event: 'chainChanged'/);
    expect(read('src/content/contentscript.ts')).toMatch(/event: 'accountsChanged'/);

    for (const lang of ['', 'en/']) {
      const api = read(`docs-dist/${lang}api.html`);
      const events = read(`docs-dist/${lang}events.html`);
      for (const m of ['bts_chainId', 'bts_accounts', 'bts_requestAccounts', 'bts_signTransaction', 'bts_signActiveTransaction', 'bts_signAndBroadcast', 'bts_signMessage']) {
        expect(api).toContain(m);
        expect(api).toContain(`id="${m}"`);
      }
      for (const ev of ['lock', 'unlock', 'chainChanged', 'accountsChanged', 'bitshares#initialized']) {
        expect(events).toContain(ev);
      }
      // Do not invent APIs in the published docs.
      expect(api + events).not.toMatch(/wallet_getPermissions|wallet_revokePermissions|eth_requestAccounts/);
    }
  });

  it('lists all 78 operations from ops.ts and both public networks without the faucet field', () => {
    const ops = read('src/lib/ops.ts');
    const names = [...ops.matchAll(/op\(\d+,\s*'([a-z0-9_]+)'/g)].map((m) => m[1]);
    expect(names).toHaveLength(78);
    const zh = read('docs-dist/operations.html');
    const en = read('docs-dist/en/operations.html');
    for (const n of names) {
      expect(zh, n).toContain(n);
      expect(en, n).toContain(n);
    }
    const nets = read('docs-dist/networks.html') + read('docs-dist/en/networks.html');
    expect(nets).toContain('4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8');
    expect(nets).toContain('39f5e2ede1f8bc1a3a54a7914414e3779e33193f1f5693510e73cb7a87617447');
    expect(nets).toContain('wss://api.bitshares.dev');
  });

  it('never mentions the faucet URL or a referrer account in docs, typings, or the test page', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(join(root, dir), { withFileTypes: true })) {
        const rel = join(dir, name.name);
        if (name.isDirectory()) walk(rel);
        else if (/\.(md|html|js|css|d\.ts|mjs)$/.test(name.name)) files.push(rel);
      }
    };
    walk('docs');
    walk('docs-dist');
    walk('examples/dapp-test');
    files.push('README.md', 'CONTRIBUTING.md', 'scripts/build-docs.mjs');
    const forbidden = /43\.167\.238\.79|34\.182\.28\.26|faucet/i;
    for (const f of files) {
      if (f.endsWith('docs.test.ts')) continue;
      expect(read(f), f).not.toMatch(forbidden);
    }
  });

  it('typings cover the real provider surface', () => {
    const dts = read('docs/typings/bitshares-provider.d.ts');
    expect(dts).toContain('interface CubWalletProvider');
    expect(dts).toContain('isCubWallet: true');
    expect(dts).toContain("method: 'bts_signActiveTransaction'");
    expect(dts).toContain("method: 'bts_signAndBroadcast'");
    expect(dts).toContain("method: 'bts_signMessage'");
    expect(dts).toContain('CubSignMessageResult');
    expect(dts).toContain("event: 'chainChanged'");
    expect(dts).toContain('bitshares#initialized');
    expect(dts).toContain('interface Window');
  });

  it('test page keeps existing behavior and adds method/event/op coverage', () => {
    const html = read('examples/dapp-test/index.html');
    const js = read('examples/dapp-test/app.js');
    for (const id of [
      'provider-status', 'network', 'chain-id', 'node-url', 'connect', 'accounts',
      'tf-to', 'tf-amount', 'tf-asset', 'tf-memo', 'tf-submit', 'tf-broadcast',
      'order-sign', 'order-broadcast', 'cancel-sign', 'cancel-broadcast',
      'anyop-select', 'anyop-submit', 'anyop-broadcast', 'op-forms', 'log',
    ]) {
      expect(html, id).toContain(`data-testid="${id}"`);
    }
    expect(html).toContain('data-testid="net-badge"');
    expect(html).toContain('data-testid="disconnect"');
    expect(html).toContain('data-testid="event-log"');
    expect(html).toContain('data-testid="last-request"');
    expect(html).toContain('data-testid="last-response"');
    expect(html).toContain('data-testid="swap-sign"');
    expect(html).toContain('data-testid="prop-sign"');
    expect(html).toContain('会广播');
    expect(html).toContain('https://cubwallet.github.io/docs/api.html#bts_requestAccounts');
    expect(js).toContain("request('bts_requestAccounts')");
    expect(js).toContain("'bts_signAndBroadcast'");
    expect(js).toContain("'bts_signMessage'");
    expect(html).toContain('data-testid="sign-message"');
    expect(html).toContain('data-testid="msg-text"');
    expect(js).toContain('liquidity_pool_exchange');
    expect(js).toContain('proposal_create');
    expect(js).toContain("provider.on('lock'");
    expect(js).toContain("provider.on('unlock'");
    expect(js).toContain("provider.on('chainChanged'");
    expect(js).toContain("bitshares#initialized");
  });
});
