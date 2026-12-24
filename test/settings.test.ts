import { describe, it, expect } from 'vitest';
import {
  defaultSettings, normalizeSettings, applyNodeEdit, nodeOrder, validateNodeUrl, nodeWebSocketUrl, validateEsUrl, applyPreferenceUpdate, normalizePreferences, normalizeTransferAlertMin, DEFAULT_PREFERENCES, walletRpcNodeUrl, isLanRpcHost,
} from '../src/lib/settings';

describe('node settings', () => {
  it('defaults: api.bitshares.dev first and active, ES = es.bitshares.dev, testnet has no ES', () => {
    const d = defaultSettings();
    expect(d.networks.mainnet.nodes[0]!.url).toBe('wss://api.bitshares.dev');
    expect(d.networks.mainnet.active).toBe('wss://api.bitshares.dev');
    expect(d.networks.mainnet.nodes.at(-1)!.url).toBe('ws://127.0.0.1:8090');
    expect(d.networks.mainnet.nodes.at(-1)!.builtin).toBe(true);
    expect(d.networks.testnet.nodes.at(-1)!.url).toBe('ws://127.0.0.1:8090');
    expect(d.networks.testnet.nodes[0]!.url).toBe('wss://testnet.dex.trading/');
    expect(d.networks.testnet.active).toBe('wss://testnet.dex.trading/');
    expect(d.networks.testnet.nodes.map((n) => n.url)).not.toContain('wss://testnet.xbts.io/ws');
    expect(d.networks.mainnet.es).toBe('https://es.bitshares.dev');
    expect(d.networks.testnet.es).toBe('');
    expect(d.networks.testnet.nodes.length).toBeGreaterThan(0);
    expect(new Set(d.networks.mainnet.nodes.map((n) => n.url)).size).toBe(d.networks.mainnet.nodes.length);
    expect(nodeOrder(d.networks.mainnet)[0]).toBe('wss://api.bitshares.dev');
  });
  it('picks a legal wallet node for dApps, preferring the live connection', () => {
    const d = defaultSettings();
    expect(walletRpcNodeUrl('wss://api.bts.mobi/ws', d.networks.mainnet)).toBe('wss://api.bts.mobi/ws');
    expect(walletRpcNodeUrl(null, d.networks.mainnet)).toBe('wss://api.bitshares.dev');
    expect(walletRpcNodeUrl('http://127.0.0.1:8090', d.networks.mainnet)).toBe('ws://127.0.0.1:8090');
    expect(walletRpcNodeUrl('ftp://example.com', { ...d.networks.mainnet, active: null, nodes: [] })).toBeUndefined();
  });
  it('url validation', () => {
    expect(validateNodeUrl(' wss://node.example.com/ws ')).toBe('wss://node.example.com/ws');
    expect(() => validateNodeUrl('ws://node.example.com')).toThrow(/wss/);
    expect(() => validateNodeUrl('https://node.example.com')).toThrow(/wss/);
    expect(() => validateNodeUrl('http://node.example.com')).toThrow(/wss/);
    expect(() => validateNodeUrl('wss://u:p@node.example.com')).toThrow(/用户名/);
    expect(() => validateNodeUrl('not a url')).toThrow();
    expect(validateNodeUrl('ws://127.0.0.1:8090')).toBe('ws://127.0.0.1:8090');
    expect(validateNodeUrl('ws://localhost:8090')).toBe('ws://localhost:8090');
    expect(validateNodeUrl('ws://192.168.68.179:8090')).toBe('ws://192.168.68.179:8090');
    expect(validateNodeUrl('ws://10.0.0.2:8090')).toBe('ws://10.0.0.2:8090');
    expect(validateNodeUrl('ws://172.16.0.10:8090')).toBe('ws://172.16.0.10:8090');
    expect(validateNodeUrl('ws://172.31.255.1:8090')).toBe('ws://172.31.255.1:8090');
    expect(validateNodeUrl('ws://bitshares.local:8090')).toBe('ws://bitshares.local:8090');
    expect(validateNodeUrl('ws://node.local:8090')).toBe('ws://node.local:8090');
    expect(validateNodeUrl('http://127.0.0.1:8090')).toBe('http://127.0.0.1:8090');
    expect(validateNodeUrl('http://localhost:8090')).toBe('http://localhost:8090');
    expect(validateNodeUrl('wss://localhost:8090')).toBe('wss://localhost:8090');
    expect(() => validateNodeUrl('ws://8.8.8.8:8090')).toThrow(/局域网/);
    expect(() => validateNodeUrl('ws://example.com:8090')).toThrow(/wss/);
    expect(() => validateNodeUrl('http://192.168.1.10:8090')).toThrow(/wss/);
    expect(() => validateNodeUrl('ftp://192.168.1.10:8090')).toThrow();
    expect(isLanRpcHost('192.168.68.179')).toBe(true);
    expect(isLanRpcHost('10.0.0.2')).toBe(true);
    expect(isLanRpcHost('172.16.0.10')).toBe(true);
    expect(isLanRpcHost('node.local')).toBe(true);
    expect(isLanRpcHost('8.8.8.8')).toBe(false);
    expect(isLanRpcHost('example.com')).toBe(false);
    expect(nodeWebSocketUrl('http://127.0.0.1:8090')).toBe('ws://127.0.0.1:8090');
    expect(nodeWebSocketUrl('http://localhost:8090')).toBe('ws://localhost:8090');
    expect(nodeWebSocketUrl('ws://127.0.0.1:8090')).toBe('ws://127.0.0.1:8090');
    expect(validateEsUrl('https://es.example.com/')).toBe('https://es.example.com');
    expect(validateEsUrl('')).toBe('');
    expect(() => validateEsUrl('http://es.example.com')).toThrow(/https/);
    expect(() => validateEsUrl('https://a:b@es.example.com')).toThrow();
    expect(() => validateEsUrl('https://es.example.com/?x=1')).toThrow();
  });
  it('add / edit / move / setActive / remove / reset', () => {
    let n = defaultSettings().networks.mainnet;
    n = applyNodeEdit(n, { op: 'add', url: 'wss://my.node/ws', label: '我的节点' }, 'mainnet');
    expect(n.nodes.at(-1)).toEqual({ url: 'wss://my.node/ws', label: '我的节点' });
    expect(() => applyNodeEdit(n, { op: 'add', url: 'ws://127.0.0.1:8090' }, 'mainnet')).toThrow(/已在/);
    n = applyNodeEdit(n, { op: 'add', url: 'ws://localhost:8090' }, 'mainnet');
    expect(n.nodes.at(-1)).toEqual({ url: 'ws://localhost:8090', label: undefined });
    n = applyNodeEdit(n, { op: 'add', url: 'ws://192.168.68.179:8090', label: '局域网节点' }, 'mainnet');
    expect(n.nodes.at(-1)).toEqual({ url: 'ws://192.168.68.179:8090', label: '局域网节点' });
    n = applyNodeEdit(n, { op: 'setActive', url: 'ws://192.168.68.179:8090' }, 'mainnet');
    expect(nodeOrder(n)[0]).toBe('ws://192.168.68.179:8090');
    n = applyNodeEdit(n, { op: 'add', url: 'http://localhost:8090', label: '本机 HTTP' }, 'mainnet');
    expect(n.nodes.at(-1)).toEqual({ url: 'http://localhost:8090', label: '本机 HTTP' });
    n = applyNodeEdit(n, { op: 'setActive', url: 'ws://127.0.0.1:8090' }, 'mainnet');
    expect(nodeOrder(n)[0]).toBe('ws://127.0.0.1:8090');
    expect(nodeOrder(n)).toContain('wss://api.bitshares.dev');
    expect(() => applyNodeEdit(n, { op: 'remove', url: 'ws://127.0.0.1:8090' }, 'mainnet')).toThrow(/内置/);
    expect(() => applyNodeEdit(n, { op: 'add', url: 'wss://my.node/ws' }, 'mainnet')).toThrow(/已在/);
    n = applyNodeEdit(n, { op: 'setActive', url: 'wss://my.node/ws' }, 'mainnet');
    expect(nodeOrder(n)[0]).toBe('wss://my.node/ws');
    n = applyNodeEdit(n, { op: 'edit', url: 'wss://my.node/ws', newUrl: 'wss://my.node/v2' }, 'mainnet');
    expect(n.active).toBe('wss://my.node/v2');
    n = applyNodeEdit(n, { op: 'move', url: 'wss://my.node/v2', to: 0 }, 'mainnet');
    expect(n.nodes[0]!.url).toBe('wss://my.node/v2');
    expect(() => applyNodeEdit(n, { op: 'remove', url: 'wss://api.bitshares.dev' }, 'mainnet')).toThrow(/内置/);
    expect(() => applyNodeEdit(n, { op: 'edit', url: 'wss://api.bitshares.dev', newUrl: 'wss://x' }, 'mainnet')).toThrow(/内置/);
    n = applyNodeEdit(n, { op: 'remove', url: 'wss://my.node/v2' }, 'mainnet');
    expect(n.active).toBeNull(); // automatic
    expect(nodeOrder(n)[0]).toBe('wss://api.bitshares.dev');
    n = applyNodeEdit(n, { op: 'setEs', url: '' }, 'mainnet');
    expect(n.es).toBe('');
    n = applyNodeEdit(n, { op: 'reset' }, 'mainnet');
    expect(n).toEqual(defaultSettings().networks.mainnet);
    expect(() => applyNodeEdit(n, { op: 'setActive', url: 'wss://unknown' }, 'mainnet')).toThrow();
  });
  it('normalizeSettings keeps custom nodes, drops invalid ones, adds new built-ins', () => {
    const stored = {
      networks: {
        mainnet: { nodes: [{ url: 'wss://custom.node' }, { url: 'http://bad' }, { url: 'ws://127.0.0.1:8090' }, { url: 'http://localhost:8090' }, { url: 'wss://api.bts.mobi/ws', builtin: true }], active: 'wss://custom.node', es: 'https://es2.example' },
      },
      preferences: { theme: 'dark', language: 'xx' },
    };
    const s = normalizeSettings(stored);
    expect(s.networks.mainnet.nodes[0]!.url).toBe('wss://custom.node');
    expect(s.networks.mainnet.nodes.some((n) => n.url === 'http://bad')).toBe(false);
    expect(s.networks.mainnet.nodes.some((n) => n.url === 'ws://127.0.0.1:8090')).toBe(true);
    expect(s.networks.mainnet.nodes.some((n) => n.url === 'http://localhost:8090')).toBe(true);
    expect(s.networks.mainnet.nodes.some((n) => n.url === 'wss://api.bitshares.dev')).toBe(true);
    expect(s.networks.mainnet.active).toBe('wss://custom.node');
    expect(s.networks.mainnet.es).toBe('https://es2.example');
    expect(s.preferences.theme).toBe('dark');
    expect(s.preferences.language).toBe('zh');
    expect(normalizeSettings(undefined)).toEqual(defaultSettings());
  });
  it('drops retired built-in nodes that are no longer in defaults', () => {
    const stored = {
      networks: {
        mainnet: {
          nodes: [
            { url: 'wss://api.bitshares.dev', builtin: true },
            { url: 'wss://cloud.xbts.io/ws', builtin: true },
            { url: 'wss://public.xbts.io/ws', builtin: true },
            { url: 'wss://btsws.roelandp.nl/ws', builtin: true },
            { url: 'wss://my-custom.example/ws' },
          ],
          active: 'wss://cloud.xbts.io/ws',
          es: 'https://es.bitshares.dev',
        },
      },
    };
    const s = normalizeSettings(stored);
    const urls = s.networks.mainnet.nodes.map((n) => n.url);
    expect(urls).not.toContain('wss://cloud.xbts.io/ws');
    expect(urls).not.toContain('wss://public.xbts.io/ws');
    expect(urls).not.toContain('wss://btsws.roelandp.nl/ws');
    expect(urls).toContain('wss://api.bitshares.dev');
    expect(urls).toContain('wss://my-custom.example/ws');
    expect(s.networks.mainnet.active).toBe('wss://api.bitshares.dev');
  });
  it('drops retired wss://node.xbts.io/ws from saved settings and falls back to the default mainnet node', () => {
    const stored = {
      networks: {
        mainnet: {
          nodes: [
            { url: 'wss://api.bitshares.dev', builtin: true },
            { url: 'wss://api.bts.mobi/ws', builtin: true },
            { url: 'wss://dex.iobanker.com/ws', builtin: true },
            { url: 'wss://node.xbts.io/ws', builtin: true },
            { url: 'wss://api.dex.trading/', builtin: true },
            { url: 'wss://my-custom.example/ws' },
            { url: 'ws://127.0.0.1:8090', builtin: true },
          ],
          active: 'wss://node.xbts.io/ws',
          es: 'https://es.bitshares.dev',
        },
        testnet: {
          nodes: [
            { url: 'wss://testnet.dex.trading/', builtin: true },
            { url: 'wss://testnet.xbts.io/ws', builtin: true },
            { url: 'ws://127.0.0.1:8090', builtin: true },
          ],
          active: 'wss://testnet.xbts.io/ws',
          es: '',
        },
      },
    };
    const s = normalizeSettings(stored);
    const urls = s.networks.mainnet.nodes.map((n) => n.url);
    expect(urls).not.toContain('wss://node.xbts.io/ws');
    expect(urls).toContain('wss://api.bitshares.dev');
    expect(urls).toContain('wss://my-custom.example/ws');
    expect(s.networks.mainnet.active).toBe('wss://api.bitshares.dev');
    expect(s.networks.testnet.nodes.map((n) => n.url)).not.toContain('wss://testnet.xbts.io/ws');
    expect(s.networks.testnet.nodes.map((n) => n.url)).toContain('wss://testnet.dex.trading/');
    expect(s.networks.testnet.nodes.map((n) => n.url)).toContain('ws://127.0.0.1:8090');
    expect(s.networks.testnet.active).toBe('wss://testnet.dex.trading/');
    expect(defaultSettings().networks.mainnet.nodes.map((n) => n.url)).not.toContain('wss://node.xbts.io/ws');
    expect(defaultSettings().networks.testnet.nodes.map((n) => n.url)).not.toContain('wss://testnet.xbts.io/ws');
  });
  it('drops retired wss://testnet.xbts.io/ws and keeps other custom testnet nodes', () => {
    const stored = {
      networks: {
        testnet: {
          nodes: [
            { url: 'wss://testnet.dex.trading/', builtin: true },
            { url: 'wss://testnet.xbts.io/ws', builtin: true },
            { url: 'wss://my-testnet.example/ws' },
            { url: 'ws://127.0.0.1:8090', builtin: true },
          ],
          active: 'wss://my-testnet.example/ws',
          es: '',
        },
      },
    };
    const s = normalizeSettings(stored);
    const urls = s.networks.testnet.nodes.map((n) => n.url);
    expect(urls).not.toContain('wss://testnet.xbts.io/ws');
    expect(urls).toContain('wss://testnet.dex.trading/');
    expect(urls).toContain('wss://my-testnet.example/ws');
    expect(urls).toContain('ws://127.0.0.1:8090');
    expect(s.networks.testnet.active).toBe('wss://my-testnet.example/ws');
  });
  it('also drops wss://node.xbts.io/ws if it was saved without the builtin flag', () => {
    const stored = {
      networks: {
        mainnet: {
          nodes: [
            { url: 'wss://api.bitshares.dev', builtin: true },
            { url: 'wss://node.xbts.io/ws' },
            { url: 'wss://my-custom.example/ws' },
          ],
          active: 'wss://my-custom.example/ws',
        },
      },
    };
    const s = normalizeSettings(stored);
    const urls = s.networks.mainnet.nodes.map((n) => n.url);
    expect(urls).not.toContain('wss://node.xbts.io/ws');
    expect(urls).toContain('wss://my-custom.example/ws');
    expect(s.networks.mainnet.active).toBe('wss://my-custom.example/ws');
  });
});

describe('preferences', () => {
  it('strict partial update', () => {
    const p = applyPreferenceUpdate(DEFAULT_PREFERENCES, { theme: 'dark', hideZeroBalances: true, language: 'en', currency: 'USD', defaultNetwork: 'testnet' });
    expect(p).toEqual({
      theme: 'dark', hideZeroBalances: true, language: 'en', currency: 'USD', defaultNetwork: 'testnet', remoteWhitelist: true,
      proposalAlerts: true, callOrderAlerts: true, callOrderWarnExtra: 300,
      transferAlerts: true, orderFillAlerts: true, transferAlertMin: '',
    });
    expect(applyPreferenceUpdate(DEFAULT_PREFERENCES, { transferAlerts: false, orderFillAlerts: false, transferAlertMin: '0.50' })).toMatchObject({
      transferAlerts: false, orderFillAlerts: false, transferAlertMin: '0.50',
    });
    expect(normalizeTransferAlertMin('0')).toBe('');
    expect(normalizeTransferAlertMin('0.0')).toBe('');
    expect(normalizeTransferAlertMin('1.25')).toBe('1.25');
    expect(normalizeTransferAlertMin('-1')).toBe('');
    expect(normalizeTransferAlertMin('1e2')).toBe('');
    expect(normalizePreferences({ ...DEFAULT_PREFERENCES, transferAlerts: undefined, orderFillAlerts: undefined }).transferAlerts).toBe(true);
    expect(() => applyPreferenceUpdate(DEFAULT_PREFERENCES, { transferAlertMin: '0' })).toThrow(/无效/);
    expect(() => applyPreferenceUpdate(DEFAULT_PREFERENCES, { transferAlerts: 'yes' })).toThrow(/无效/);
    expect(() => applyPreferenceUpdate(DEFAULT_PREFERENCES, { theme: 'neon' })).toThrow(/无效/);
    expect(() => applyPreferenceUpdate(DEFAULT_PREFERENCES, { evil: 1 })).toThrow(/未知/);
    expect(() => applyPreferenceUpdate(DEFAULT_PREFERENCES, { hideZeroBalances: 'yes' })).toThrow(/无效/);
    // the old "keep unlocked in session" switch is gone (the session key is always kept in storage.session)
    expect(() => applyPreferenceUpdate(DEFAULT_PREFERENCES, { persistUnlock: true })).toThrow(/未知/);
    expect(normalizePreferences({ ...DEFAULT_PREFERENCES, persistUnlock: false } as never)).not.toHaveProperty('persistUnlock');
  });
});
