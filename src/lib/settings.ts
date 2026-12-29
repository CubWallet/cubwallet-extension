/**
 * User-editable settings: per-network API node list + Elasticsearch endpoint, and UI preferences.
 * Pure data + validation (no chrome.* here) so it can be unit tested and reused by a future UI.
 */
import { NETWORKS, NetworkId } from './networks';

export interface NodeEntry {
  url: string;
  /** shipped with the wallet (can be disabled but not edited/removed) */
  builtin?: boolean;
  label?: string;
}
export interface NetworkSettings {
  nodes: NodeEntry[];
  /** preferred node url; null = automatic (first reachable in list order) */
  active: string | null;
  /** Elasticsearch base url for account history ('' = disabled, use node history only) */
  es: string;
  /** block explorer base url (hash routes #/tx/…, #/account/…); '' = no links */
  explorer: string;
}
export type Currency = 'none' | 'BTS' | 'USD' | 'CNY' | 'EUR';
export type Language = 'zh' | 'en';
export type Theme = 'light' | 'dark' | 'system';
export interface Preferences {
  currency: Currency;
  language: Language;
  hideZeroBalances: boolean;
  theme: Theme;
  defaultNetwork: NetworkId;
  /** Fetch the latest swap asset whitelist from the project repo (once a day; bundled copy otherwise). */
  remoteWhitelist: boolean;
  /** Badge, home banner, and notification when a proposal still needs this wallet's approval. */
  proposalAlerts: boolean;
  /** Badge, home card, and notification when a debt position approaches liquidation. */
  callOrderAlerts: boolean;
  /**
   * Warn when collateral ratio is within this many thousandths of MCR.
   * 300 means MCR + 0.3 (e.g. 175% MCR warns at 205%).
   */
  callOrderWarnExtra: number;
  /** Notification when the account receives a transfer. */
  transferAlerts: boolean;
  /** Notification when one of the account's limit orders is filled, in full or in part. */
  orderFillAlerts: boolean;
  /**
   * Skip incoming-transfer alerts below this many whole units of the received asset.
   * Empty means no minimum. Compared per asset, using that asset's precision.
   */
  transferAlertMin: string;
}
export interface Settings {
  version: 1;
  networks: Record<NetworkId, NetworkSettings>;
  preferences: Preferences;
}

export const DEFAULT_NODE: Record<NetworkId, string> = {
  mainnet: 'wss://api.bitshares.dev',
  testnet: 'wss://testnet.dex.trading/',
};
/** Built-in RPCs removed from the shipped list; drop them from saved settings on load. */
export const RETIRED_NODE_URLS = new Set(['wss://node.xbts.io/ws', 'wss://testnet.xbts.io/ws']);
export const DEFAULT_ES: Record<NetworkId, string> = {
  mainnet: 'https://es.bitshares.dev',
  testnet: '', // no public testnet ES known
};
/** BitSharesScan: hash router, network chosen by ?network= (before the hash) */
export const DEFAULT_EXPLORER: Record<NetworkId, string> = {
  mainnet: 'https://bitsharescan.github.io/',
  testnet: 'https://bitsharescan.github.io/?network=testnet',
};
/** Previous shipped defaults; still-saved copies are migrated, custom URLs are kept. */
const PREVIOUS_DEFAULT_EXPLORER: Record<NetworkId, readonly string[]> = {
  mainnet: ['https://bitsharescan.deed.page/', 'https://bitsharescan.deed.page', 'https://bitsharescan.deed.page/#/', 'https://bitsharescan.deed.page#'],
  testnet: [
    'https://bitsharescan.deed.page/?network=testnet',
    'https://bitsharescan.deed.page?network=testnet',
    'https://bitsharescan.deed.page/?network=testnet#/',
    'https://bitsharescan.deed.page/?network=testnet#',
  ],
};
export const DEFAULT_CALL_WARN_EXTRA = 300;
export const DEFAULT_PREFERENCES: Preferences = {
  currency: 'CNY', language: 'zh', hideZeroBalances: false, theme: 'system', defaultNetwork: 'mainnet', remoteWhitelist: true,
  proposalAlerts: true, callOrderAlerts: true, callOrderWarnExtra: DEFAULT_CALL_WARN_EXTRA,
  transferAlerts: true, orderFillAlerts: true, transferAlertMin: '',
};

/** First-install language: browser locale if English, otherwise zh. */
export function detectBrowserLanguage(): Language {
  const raw = (typeof navigator !== 'undefined' && navigator.language) ? navigator.language : '';
  return raw.toLowerCase().startsWith('en') ? 'en' : 'zh';
}

export function defaultSettings(): Settings {
  const net = (id: NetworkId): NetworkSettings => ({
    nodes: [...new Set([DEFAULT_NODE[id], ...NETWORKS[id].nodes])].map((url) => ({ url, builtin: true })),
    active: DEFAULT_NODE[id],
    es: DEFAULT_ES[id],
    explorer: DEFAULT_EXPLORER[id],
  });
  return { version: 1, networks: { mainnet: net('mainnet'), testnet: net('testnet') }, preferences: { ...DEFAULT_PREFERENCES } };
}

const MAX_NODES = 30;

/** Loopback hosts that may use unencrypted local RPC (ws:// or http://). */
export function isLocalRpcHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

function ipv4Octets(hostname: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!m) return null;
  const oct = m.slice(1).map(Number) as [number, number, number, number];
  if (oct.some((n) => n > 255)) return null;
  return oct;
}

function isPrivateOrLinkLocalIpv4(hostname: string): boolean {
  const oct = ipv4Octets(hostname);
  if (!oct) return false;
  const [a, b] = oct;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

function isPrivateOrLinkLocalIpv6(hostname: string): boolean {
  if (!hostname.includes(':')) return false;
  const h = hostname.toLowerCase();
  if (h.startsWith('fc') || h.startsWith('fd')) return true;
  return h.startsWith('fe8') || h.startsWith('fe9') || h.startsWith('fea') || h.startsWith('feb');
}

/** Loopback, RFC1918 / link-local addresses, and mDNS `.local` names. */
export function isLanRpcHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (isLocalRpcHost(h)) return true;
  if (h.endsWith('.local') && h.length > '.local'.length && !h.includes('..')) return true;
  return isPrivateOrLinkLocalIpv4(h) || isPrivateOrLinkLocalIpv6(h);
}

/**
 * Public nodes: wss:// only.
 * Local and LAN nodes: also ws://.
 * Local nodes (localhost / 127.0.0.1 / ::1): also http://.
 * No credentials, no fragments, sane length. Returns the trimmed url.
 */
export function validateNodeUrl(input: string): string {
  const s = String(input ?? '').trim();
  if (s.length > 200) throw new Error('节点地址过长');
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new Error(`节点地址格式不正确:${s}`);
  }
  const local = isLocalRpcHost(u.hostname);
  const lan = isLanRpcHost(u.hostname);
  const allowed = u.protocol === 'wss:'
    || (u.protocol === 'ws:' && lan)
    || (u.protocol === 'http:' && local);
  if (!allowed) throw new Error('节点地址须为 wss://,或本机/局域网的 ws://,或本机的 http://(localhost 或 127.0.0.1)');
  if (u.username || u.password) throw new Error('节点地址不能包含用户名或密码');
  if (u.hash) throw new Error('节点地址不能包含 #');
  return s;
}

/** BitShares RPC speaks WebSocket; map a stored http(s) URL onto ws(s) for the client. */
export function nodeWebSocketUrl(url: string): string {
  const s = String(url ?? '').trim();
  if (s.startsWith('https://')) return `wss://${s.slice('https://'.length)}`;
  if (s.startsWith('http://')) return `ws://${s.slice('http://'.length)}`;
  return s;
}
/** https:// only, no credentials/query/fragment. Returns url without trailing slash. '' allowed (disabled). */
export function validateEsUrl(input: string): string {
  const s = String(input ?? '').trim();
  if (!s) return '';
  if (s.length > 200) throw new Error('ES 地址过长');
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new Error(`ES 地址格式不正确:${s}`);
  }
  if (u.protocol !== 'https:') throw new Error('ES 地址必须以 https:// 开头');
  if (u.username || u.password) throw new Error('ES 地址不能包含用户名或密码(钱包只做匿名只读查询)');
  if (u.search || u.hash) throw new Error('ES 地址不能包含 ? 或 #');
  return s.replace(/\/+$/, '');
}

/** https:// only, no credentials / fragment (the wallet appends #/<route>); query allowed (?network=). '' allowed. */
export function validateExplorerUrl(input: string): string {
  const s = String(input ?? '').trim();
  if (!s) return '';
  if (s.length > 200) throw new Error('区块浏览器地址过长');
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new Error(`区块浏览器地址格式不正确:${s}`);
  }
  if (u.protocol !== 'https:') throw new Error('区块浏览器地址必须以 https:// 开头');
  if (u.username || u.password) throw new Error('区块浏览器地址不能包含用户名或密码');
  if (u.hash && u.hash !== '#' && u.hash !== '#/') throw new Error('区块浏览器地址不能包含 # 路由(钱包会自动追加 #/tx/… 等)');
  return s.replace(/#\/?$/, '');
}

export type ExplorerKind = 'tx' | 'account' | 'block' | 'asset' | 'op' | 'pool' | 'object';
/** BitSharesScan-style hash route: <base>#/<kind>/<id> */
export function explorerLink(base: string, kind: ExplorerKind, id: string | number): string | null {
  if (!base) return null;
  const root = base.replace(/#\/?$/, '');
  return `${root}#/${kind}/${encodeURIComponent(String(id))}`;
}

function migrateExplorerUrl(url: string, network: NetworkId): string {
  const trimmed = String(url ?? '').trim();
  if (PREVIOUS_DEFAULT_EXPLORER[network].includes(trimmed)) return DEFAULT_EXPLORER[network];
  const validated = validateExplorerUrl(trimmed);
  if (PREVIOUS_DEFAULT_EXPLORER[network].includes(validated)) return DEFAULT_EXPLORER[network];
  return validated;
}

/** Merge stored (possibly old/partial) settings over defaults; built-in nodes added in new versions appear. */
export function normalizeSettings(stored: unknown): Settings {
  const d = defaultSettings();
  const s = (stored && typeof stored === 'object' ? stored : {}) as Partial<Settings>;
  for (const id of Object.keys(d.networks) as NetworkId[]) {
    const st = s.networks?.[id];
    if (!st) continue;
    const custom = (st.nodes ?? []).filter((n) => !n.builtin && !RETIRED_NODE_URLS.has(n.url)).flatMap((n) => {
      try {
        return [{ url: validateNodeUrl(n.url), label: typeof n.label === 'string' ? n.label.slice(0, 40) : undefined }];
      } catch {
        return [];
      }
    });
    // keep the user's order for known urls, then any new built-ins
    const builtinUrls = new Set(d.networks[id].nodes.map((n) => n.url));
    const ordered: NodeEntry[] = [];
    for (const n of st.nodes ?? []) {
      if (RETIRED_NODE_URLS.has(n.url)) continue;
      if (builtinUrls.has(n.url) && !ordered.some((x) => x.url === n.url)) ordered.push({ url: n.url, builtin: true });
      else { const c = custom.find((x) => x.url === n.url); if (c && !ordered.some((x) => x.url === c.url)) ordered.push(c); }
    }
    for (const n of d.networks[id].nodes) if (!ordered.some((x) => x.url === n.url)) ordered.push(n);
    d.networks[id].nodes = ordered.slice(0, MAX_NODES);
    const storedActive = st.active && RETIRED_NODE_URLS.has(st.active) ? DEFAULT_NODE[id] : st.active;
    d.networks[id].active = storedActive && ordered.some((x) => x.url === storedActive) ? storedActive : storedActive === null ? null : d.networks[id].active;
    try {
      d.networks[id].es = st.es === undefined ? d.networks[id].es : validateEsUrl(st.es);
    } catch {
      /* keep default */
    }
    try {
      d.networks[id].explorer = st.explorer === undefined ? d.networks[id].explorer : migrateExplorerUrl(st.explorer, id);
    } catch {
      /* keep default */
    }
  }
  d.preferences = normalizePreferences({ ...d.preferences, ...(s.preferences ?? {}) });
  return d;
}

export function normalizePreferences(p: Partial<Preferences>): Preferences {
  const pick = <T extends string>(v: unknown, allowed: readonly T[], dflt: T): T => (allowed.includes(v as T) ? (v as T) : dflt);
  return {
    currency: pick(p.currency, ['none', 'BTS', 'USD', 'CNY', 'EUR'] as const, DEFAULT_PREFERENCES.currency),
    language: pick(p.language, ['zh', 'en'] as const, DEFAULT_PREFERENCES.language),
    hideZeroBalances: typeof p.hideZeroBalances === 'boolean' ? p.hideZeroBalances : DEFAULT_PREFERENCES.hideZeroBalances,
    theme: pick(p.theme, ['light', 'dark', 'system'] as const, DEFAULT_PREFERENCES.theme),
    defaultNetwork: pick(p.defaultNetwork, Object.keys(NETWORKS) as NetworkId[], DEFAULT_PREFERENCES.defaultNetwork),
    remoteWhitelist: typeof p.remoteWhitelist === 'boolean' ? p.remoteWhitelist : DEFAULT_PREFERENCES.remoteWhitelist,
    proposalAlerts: typeof p.proposalAlerts === 'boolean' ? p.proposalAlerts : DEFAULT_PREFERENCES.proposalAlerts,
    callOrderAlerts: typeof p.callOrderAlerts === 'boolean' ? p.callOrderAlerts : DEFAULT_PREFERENCES.callOrderAlerts,
    callOrderWarnExtra: normalizeWarnExtra(p.callOrderWarnExtra),
    transferAlerts: typeof p.transferAlerts === 'boolean' ? p.transferAlerts : DEFAULT_PREFERENCES.transferAlerts,
    orderFillAlerts: typeof p.orderFillAlerts === 'boolean' ? p.orderFillAlerts : DEFAULT_PREFERENCES.orderFillAlerts,
    transferAlertMin: normalizeTransferAlertMin(p.transferAlertMin),
  };
}

/** True when the field is not empty, not zero, and not a plain decimal. Invalid values must not be saved. */
export function transferMinError(value: string): boolean {
  const s = value.trim();
  if (!s || /^0+(\.0+)?$/.test(s)) return false;
  return !/^\d{1,12}(\.\d{1,12})?$/.test(s);
}

export type TransferMinDraft = 'empty' | 'valid' | 'incomplete' | 'invalid';

/** Pause before a finished valid amount is stored. A shorter pause must not save a prefix. */
export const TRANSFER_MIN_SAVE_MS = 600;

/** A trailing dot is unfinished, the same while typing and after leaving the field. */
export function transferMinDraft(draft: string): TransferMinDraft {
  const v = draft.trim();
  if (!v || /^0+(\.0+)?$/.test(v)) return 'empty';
  if (/^\d{1,12}\.$/.test(v)) return 'incomplete';
  if (!/^\d{1,12}(\.\d{1,12})?$/.test(v)) return 'invalid';
  return 'valid';
}

/**
 * Value to store when a draft is finished.
 * `null` means do not store: invalid, or still incomplete (for example "10.").
 * Empty and zero clear the minimum.
 */
export function transferMinOnCommit(draft: string): { value: string | null; error: boolean } {
  const state = transferMinDraft(draft);
  if (state === 'invalid') return { value: null, error: true };
  if (state === 'incomplete') return { value: null, error: false };
  if (state === 'empty') return { value: '', error: false };
  return { value: draft.trim(), error: false };
}

/** Shown when the draft was not stored. `saved` is the value still in effect. */
export function transferMinUnsavedNote(saved: string, en: boolean): string {
  if (!saved) return en ? 'Not saved; still unlimited' : '未保存，仍为不限';
  return en ? `Not saved; still using ${saved}` : `未保存，仍使用 ${saved}`;
}

/** One status line. Invalid drafts include the format hint; an unfinished draft only says it was not saved. */
export function transferMinFeedback(kind: 'invalid' | 'incomplete', saved: string, en: boolean, withKept: boolean): string {
  const kept = transferMinUnsavedNote(saved, en);
  if (kind === 'incomplete') return kept;
  const format = en ? 'Enter 0 or a positive number, such as 1 or 0.01' : '请输入 0 或正数，例如 1 或 0.01';
  if (!withKept) return format;
  return en ? `${format}. ${kept}` : `${format}。${kept}。`;
}

/** Empty, zero, and invalid values mean "no minimum". Other decimals are kept as typed. */
export function normalizeTransferAlertMin(v: unknown): string {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  if (!s || !/^\d{1,12}(\.\d{1,12})?$/.test(s)) return '';
  if (/^0+(\.0+)?$/.test(s)) return '';
  return s;
}

/** 0–5000 thousandths above MCR (0 to +5.0). Invalid values fall back to the default. */
export function normalizeWarnExtra(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < 0 || n > 5000) return DEFAULT_CALL_WARN_EXTRA;
  return n;
}

/** Validate a partial preference update strictly (reject unknown keys / bad values instead of silently fixing). */
export function applyPreferenceUpdate(cur: Preferences, upd: Record<string, unknown>): Preferences {
  const allowed = new Set(Object.keys(DEFAULT_PREFERENCES));
  for (const k of Object.keys(upd)) if (!allowed.has(k)) throw new Error(`未知偏好设置:${k}`);
  const next = { ...cur, ...upd } as Preferences;
  const norm = normalizePreferences(next);
  for (const k of Object.keys(upd) as (keyof Preferences)[]) if (norm[k] !== next[k]) throw new Error(`偏好设置 ${k} 的值无效`);
  return norm;
}

export type NodeEdit =
  | { op: 'add'; url: string; label?: string }
  | { op: 'remove'; url: string }
  | { op: 'edit'; url: string; newUrl: string; label?: string }
  | { op: 'move'; url: string; to: number }
  | { op: 'setActive'; url: string | null }
  | { op: 'setEs'; url: string }
  | { op: 'setExplorer'; url: string }
  | { op: 'reset' };

export function applyNodeEdit(s: NetworkSettings, e: NodeEdit, network: NetworkId): NetworkSettings {
  const n: NetworkSettings = { nodes: s.nodes.map((x) => ({ ...x })), active: s.active, es: s.es, explorer: s.explorer };
  const find = (url: string) => {
    const i = n.nodes.findIndex((x) => x.url === url);
    if (i < 0) throw new Error(`列表中没有节点 ${url}`);
    return i;
  };
  switch (e.op) {
    case 'add': {
      const url = validateNodeUrl(e.url);
      if (n.nodes.some((x) => x.url === url)) throw new Error('该节点已在列表中');
      if (n.nodes.length >= MAX_NODES) throw new Error(`最多 ${MAX_NODES} 个节点`);
      n.nodes.push({ url, label: e.label?.slice(0, 40) || undefined });
      break;
    }
    case 'remove': {
      const i = find(e.url);
      if (n.nodes[i]!.builtin) throw new Error('内置节点不能删除(可以选择其它节点作为当前节点)');
      n.nodes.splice(i, 1);
      if (n.active === e.url) n.active = null;
      break;
    }
    case 'edit': {
      const i = find(e.url);
      if (n.nodes[i]!.builtin) throw new Error('内置节点不能编辑,请添加一个自定义节点');
      const url = validateNodeUrl(e.newUrl);
      if (url !== e.url && n.nodes.some((x) => x.url === url)) throw new Error('该节点已在列表中');
      n.nodes[i] = { url, label: e.label?.slice(0, 40) || undefined };
      if (n.active === e.url) n.active = url;
      break;
    }
    case 'move': {
      const i = find(e.url);
      const [x] = n.nodes.splice(i, 1);
      n.nodes.splice(Math.max(0, Math.min(n.nodes.length, e.to)), 0, x!);
      break;
    }
    case 'setActive':
      if (e.url !== null) find(e.url);
      n.active = e.url;
      break;
    case 'setEs':
      n.es = validateEsUrl(e.url);
      break;
    case 'setExplorer':
      n.explorer = validateExplorerUrl(e.url);
      break;
    case 'reset':
      return defaultSettings().networks[network];
  }
  return n;
}

/** Connection order: active first, then the rest of the list. */
export function nodeOrder(s: NetworkSettings): string[] {
  return [...new Set([...(s.active ? [s.active] : []), ...s.nodes.map((x) => x.url)])];
}

/** Node URL a dApp may reuse: the live connection first, then the configured active/custom node. */
export function walletRpcNodeUrl(connected: string | null | undefined, settings: NetworkSettings): string | undefined {
  const candidates = [connected, settings.active, ...nodeOrder(settings)];
  for (const raw of candidates) {
    if (!raw) continue;
    const ws = nodeWebSocketUrl(String(raw).trim());
    try {
      const parsed = new URL(ws);
      if (parsed.protocol === 'ws:' || parsed.protocol === 'wss:') return ws;
    } catch { /* skip invalid entries */ }
  }
  return undefined;
}
