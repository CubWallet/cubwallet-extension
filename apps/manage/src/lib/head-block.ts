/** Latest head block helpers for the manage-page status capsule. */
import { explorerBlockUrl, formatLocalTime } from './activity';
import { isDocumentHidden } from './live-refresh';
import type { RpcCache } from './rpc-cache';

export const HEAD_BLOCK_REFRESH_MS = 3000;
export const HEAD_BLOCK_DGP_METHOD = 'get_dynamic_global_properties';

export type HeadBlockInfo = {
  number: number;
  time: string | null;
};

export type HeadBlockScope = {
  network: 'mainnet' | 'testnet';
  node: string;
};

export type HeadBlockView = {
  number: number | null;
  time: string | null;
  stale: boolean;
  network: 'mainnet' | 'testnet';
  node: string;
};

export type HeadBlockClient = {
  cache: Pick<RpcCache, 'entryAge' | 'drop'>;
  db<T = unknown>(method: string, ...params: unknown[]): Promise<T>;
};

export function parseHeadBlock(dgp: unknown): HeadBlockInfo | null {
  if (!dgp || typeof dgp !== 'object') return null;
  const row = dgp as { head_block_number?: unknown; time?: unknown };
  const number = Number(row.head_block_number);
  if (!Number.isInteger(number) || number <= 0) return null;
  const time = typeof row.time === 'string' && row.time.trim() ? row.time.trim() : null;
  return { number, time };
}

export function formatHeadBlockDigits(number: number): string {
  return number.toLocaleString('en-US');
}

export function formatHeadBlockLabel(number: number | null, zh: boolean): string {
  if (number == null) return zh ? '区块 —' : 'Block —';
  const digits = formatHeadBlockDigits(number);
  return zh ? `区块 #${digits}` : `Block #${digits}`;
}

export function headBlockExplorerUrl(network: 'mainnet' | 'testnet', number: number | null): string | null {
  if (number == null) return null;
  return explorerBlockUrl(network, number);
}

export function headBlockHoverTitle(opts: {
  time: string | null;
  stale: boolean;
  zh: boolean;
  timeZone?: string;
}): string {
  const local = opts.time ? formatLocalTime(opts.time, opts.timeZone) : '';
  if (local && local !== '—') {
    if (opts.stale) {
      return opts.zh ? `最新区块时间 ${local}（节点未连接）` : `Latest block time ${local} (node offline)`;
    }
    return opts.zh ? `最新区块时间 ${local}` : `Latest block time ${local}`;
  }
  if (opts.stale) return opts.zh ? '节点未连接' : 'Node offline';
  return opts.zh ? '最新区块号' : 'Latest block number';
}

export function shouldPollHeadBlock(opts: { connected: boolean; hidden: boolean }): boolean {
  return opts.connected && !opts.hidden;
}

export function emptyHeadBlockView(scope: HeadBlockScope): HeadBlockView {
  return { number: null, time: null, stale: false, network: scope.network, node: scope.node };
}

/** Network or node switches must drop the previous chain's height immediately. */
export function shouldResetHeadBlock(prev: HeadBlockScope, next: HeadBlockScope): boolean {
  if (prev.network !== next.network) return true;
  return !!prev.node && !!next.node && prev.node !== next.node;
}

/** Hide a previous chain's height on the same render as a network or node switch. */
export function visibleHeadBlockView(view: HeadBlockView, scope: HeadBlockScope): HeadBlockView {
  if (view.network !== scope.network) return emptyHeadBlockView(scope);
  if (shouldResetHeadBlock({ network: view.network, node: view.node }, scope)) return emptyHeadBlockView(scope);
  return view;
}

export function applyHeadBlockSuccess(view: HeadBlockView, info: HeadBlockInfo, scope: HeadBlockScope): HeadBlockView {
  if (view.network !== scope.network) return view;
  if (view.node && scope.node && view.node !== scope.node) return view;
  return {
    number: info.number,
    time: info.time,
    stale: false,
    network: scope.network,
    node: scope.node || view.node,
  };
}

export function applyHeadBlockOffline(view: HeadBlockView): HeadBlockView {
  return { ...view, stale: true };
}

export function headBlockDocumentHidden(visibilityState?: string): boolean {
  return isDocumentHidden(visibilityState);
}

/**
 * Read `head_block_number` through the manage-page chain client.
 * Reuses a DGP cache entry younger than the poll interval; otherwise drops that
 * one key so the 5s dynamic TTL cannot hide a new block. In-flight RPC is shared.
 */
export async function fetchLatestHeadBlock(client: HeadBlockClient): Promise<HeadBlockInfo | null> {
  try {
    const params: unknown[] = [];
    const age = client.cache.entryAge('database', HEAD_BLOCK_DGP_METHOD, params);
    if (age == null || age >= HEAD_BLOCK_REFRESH_MS) {
      client.cache.drop('database', HEAD_BLOCK_DGP_METHOD, params);
    }
    const dgp = await client.db<Record<string, unknown>>(HEAD_BLOCK_DGP_METHOD);
    return parseHeadBlock(dgp);
  } catch {
    return null;
  }
}
