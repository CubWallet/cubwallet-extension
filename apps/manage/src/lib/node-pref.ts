import { NETWORKS, type NetworkId } from '../../../../src/lib/networks';
import { nodeWebSocketUrl } from '../../../../src/lib/settings';

export const NODE_PREF_PREFIX = 'bts-manage-node:';

export function nodePrefKey(network: NetworkId): string {
  return `${NODE_PREF_PREFIX}${network}`;
}

export function builtinNodes(network: NetworkId): string[] {
  return [...NETWORKS[network].nodes];
}

export function normalizeManageNodeUrl(input: string): string {
  const raw = String(input ?? '').trim();
  if (!raw) throw new Error('请输入节点地址');
  if (raw.length > 200) throw new Error('节点地址过长');
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('节点地址格式不正确');
  }
  if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') throw new Error('节点地址须为 ws:// 或 wss://');
  if (parsed.username || parsed.password) throw new Error('节点地址不能包含用户名或密码');
  if (parsed.hash) throw new Error('节点地址不能包含 #');
  return raw;
}

export function readPinnedNode(network: NetworkId, storage: Pick<Storage, 'getItem'> | null = safeStorage()): string | null {
  try {
    const raw = storage?.getItem(nodePrefKey(network));
    if (!raw) return null;
    return normalizeManageNodeUrl(raw);
  } catch {
    return null;
  }
}

export function writePinnedNode(network: NetworkId, url: string | null, storage: Pick<Storage, 'setItem' | 'removeItem'> | null = safeStorage()) {
  try {
    if (!url) storage?.removeItem(nodePrefKey(network));
    else storage?.setItem(nodePrefKey(network), normalizeManageNodeUrl(url));
  } catch { /* ignore quota / private mode */ }
}

export function nodeBelongsToNetwork(url: string, network: NetworkId): boolean {
  const nodes = builtinNodes(network);
  if (nodes.includes(url)) return true;
  try {
    const normalized = normalizeManageNodeUrl(url);
    return builtinNodes(network).some((n) => nodeWebSocketUrl(n) === nodeWebSocketUrl(normalized) || n === normalized);
  } catch {
    return false;
  }
}

export function shortNodeLabel(url: string): string {
  try {
    const u = new URL(url);
    return u.host + (u.pathname && u.pathname !== '/' ? u.pathname : '');
  } catch {
    return url;
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
