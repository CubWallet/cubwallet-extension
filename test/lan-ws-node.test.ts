import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyNodeEdit, defaultSettings, isLanRpcHost, validateNodeUrl } from '../src/lib/settings';
import { normalizeManageNodeUrl, httpsPageBlocksPlainWs } from '../apps/manage/src/lib/node-pref';
// @ts-ignore plain ESM build script, no type declarations
import { toFirefoxManifest } from '../scripts/firefox-manifest.mjs';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const LAN_URLS = [
  'ws://192.168.68.179:8090',
  'ws://10.0.0.2:8090',
  'ws://172.16.0.10:8090',
  'ws://bitshares.local:8090',
  'ws://node.local:8090',
];

describe('LAN ws:// node support', () => {
  it('allows Chrome, Firefox, and manage page CSP to open ws://', () => {
    const chrome = JSON.parse(read('static/manifest.json'));
    const ff = toFirefoxManifest(chrome);
    const html = read('apps/manage/index.html');
    expect(String(chrome.content_security_policy.extension_pages)).toMatch(/connect-src[^;]*\bws:/);
    expect(String(ff.content_security_policy.extension_pages)).toMatch(/connect-src[^;]*\bws:/);
    expect(html).toMatch(/connect-src[^"]*\bws:/);
    expect(chrome.permissions).toEqual(['storage', 'alarms', 'idle', 'notifications']);
    expect(chrome.host_permissions).toEqual(['http://34.182.28.26/*']);
  });

  it('accepts LAN ws:// in the extension and manage page validators', () => {
    for (const url of LAN_URLS) {
      expect(validateNodeUrl(url)).toBe(url);
      expect(normalizeManageNodeUrl(url)).toBe(url);
      expect(isLanRpcHost(new URL(url).hostname)).toBe(true);
    }
    const added = applyNodeEdit(defaultSettings().networks.mainnet, { op: 'add', url: LAN_URLS[0]! }, 'mainnet');
    expect(added.nodes.some((n) => n.url === LAN_URLS[0])).toBe(true);
  });

  it('still rejects public plaintext ws://, LAN http://, and illegal protocols in the extension', () => {
    expect(() => validateNodeUrl('ws://node.example.com')).toThrow(/wss/);
    expect(() => validateNodeUrl('ws://1.1.1.1:8090')).toThrow();
    expect(() => validateNodeUrl('http://192.168.68.179:8090')).toThrow();
    expect(() => validateNodeUrl('https://192.168.68.179:8090')).toThrow();
    expect(() => validateNodeUrl('javascript:alert(1)')).toThrow();
    expect(() => normalizeManageNodeUrl('http://192.168.68.179:8090')).toThrow(/ws/);
    expect(() => normalizeManageNodeUrl('not a url')).toThrow();
  });

  it('keeps HTTPS official pages from silently using non-local ws://', () => {
    expect(httpsPageBlocksPlainWs('ws://192.168.68.179:8090', { protocol: 'https:' })).toBe(true);
    expect(httpsPageBlocksPlainWs('ws://127.0.0.1:8090', { protocol: 'https:' })).toBe(false);
    expect(read('apps/manage/src/lib/session.tsx')).toContain('HTTPS_PLAIN_WS_HINT');
    expect(read('apps/manage/src/components/NodePicker.tsx')).toContain('httpsPageBlocksPlainWs');
    expect(read('apps/manage/src/lib/chain.ts')).toContain('httpsPageBlocksPlainWs');
  });
});
