/**
 * Read-only chain lookups for creating a liquidity pool.
 * Nothing here broadcasts a transaction.
 */
import type { ChainClient } from '../lib/chain';
import { isLifetimeMember } from '../lib/defi-ops';
import { shareAssetIssues, type ShareAssetSnapshot } from '../lib/pool-create';
import type { CreatedPoolLookup, PoolCreateContext, PoolShareInspect } from '../lib/messages';

const ASSET_ID = /^1\.3\.\d+$/;
const POOL_ID = /^1\.19\.\d+$/;

function asId(value: unknown, re: RegExp): string | null {
  if (typeof value === 'string' && re.test(value)) return value;
  if (value && typeof value === 'object' && 'instance' in value) {
    const inst = (value as { instance?: unknown }).instance;
    if (typeof inst === 'number' || (typeof inst === 'string' && /^\d+$/.test(inst))) {
      const head = re.source.startsWith('^1\\.19') ? '1.19' : '1.3';
      const id = `${head}.${inst}`;
      return re.test(id) ? id : null;
    }
  }
  return null;
}

async function nextObjectId(c: ChainClient, space: number, type: number): Promise<string | null> {
  try {
    const raw = await c.call<unknown>('database', 'get_next_object_id', [space, type, true]);
    return asId(raw, space === 1 && type === 19 ? POOL_ID : ASSET_ID);
  } catch {
    return null;
  }
}

function boundPoolId(value: unknown): string | null {
  if (value == null || value === '' || value === false) return null;
  return asId(value, POOL_ID) ?? 'unknown';
}

function snapshotOf(asset: any, dyn: any): ShareAssetSnapshot | null {
  const id = asId(asset?.id, ASSET_ID);
  if (!id) return null;
  const supply = dyn?.current_supply ?? asset?.dynamic_asset_data?.current_supply;
  return {
    id,
    symbol: String(asset.symbol ?? ''),
    precision: Number(asset.precision ?? 0),
    issuer: String(asset.issuer ?? ''),
    currentSupply: supply == null ? '' : String(supply),
    maxSupply: String(asset.options?.max_supply ?? '0'),
    marketIssued: !!asset.bitasset_data_id,
    predictionMarket: !!asset.is_prediction_market,
    boundPoolId: boundPoolId(asset.for_liquidity_pool),
    flags: Number(asset.options?.flags ?? 0),
  };
}

async function readSnapshot(c: ChainClient, assetId: string): Promise<ShareAssetSnapshot | null> {
  const [asset] = await c.getObjects([assetId]);
  if (!asset) return null;
  const dynId = typeof asset.dynamic_asset_data_id === 'string' ? asset.dynamic_asset_data_id : '';
  const [dyn] = dynId ? await c.getObjects([dynId]) : [null];
  return snapshotOf(asset, dyn);
}

async function listIssuerAssets(c: ChainClient, accountId: string): Promise<{ assets: any[]; failed: boolean }> {
  const out: any[] = [];
  const seen = new Set<string>();
  let start = '1.3.0';
  try {
    for (let page = 0; page < 20; page++) {
      const batch = await c.call<any[]>('database', 'get_assets_by_issuer', [accountId, start, 100]);
      if (!Array.isArray(batch) || batch.length === 0) break;
      let added = 0;
      for (const asset of batch) {
        const id = asId(asset?.id, ASSET_ID);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push(asset);
        added++;
      }
      if (added === 0 || batch.length < 100) break;
      const last = asId(batch[batch.length - 1]?.id, ASSET_ID);
      if (!last) break;
      start = `1.3.${BigInt(last.split('.')[2]!) + 1n}`;
    }
  } catch {
    return { assets: [], failed: true };
  }
  return { assets: out, failed: false };
}

export async function loadPoolCreateContext(c: ChainClient, accountId: string): Promise<PoolCreateContext> {
  if (!/^1\.2\.\d+$/.test(accountId)) throw new Error('账户 ID 格式不正确');
  const rows = await c.call<any[]>('database', 'get_accounts', [[accountId]]);
  const acc = rows?.[0];
  if (!acc) throw new Error('账户不存在');
  const isLifetime = isLifetimeMember(acc);
  const [nextAssetId, nextPoolId, issued] = await Promise.all([
    nextObjectId(c, 1, 3),
    nextObjectId(c, 1, 19),
    listIssuerAssets(c, accountId),
  ]);
  const needDyn = issued.assets.filter((a) => a && !a.bitasset_data_id && !a.is_prediction_market && !boundPoolId(a.for_liquidity_pool));
  const dynIds = needDyn.map((a) => String(a.dynamic_asset_data_id ?? '')).filter((id) => /^2\.3\.\d+$/.test(id));
  const dynById = new Map<string, any>();
  for (let i = 0; i < dynIds.length; i += 80) {
    const slice = dynIds.slice(i, i + 80);
    const objs = await c.getObjects(slice);
    objs.forEach((o, idx) => { if (o) dynById.set(slice[idx]!, o); });
  }
  const eligible: ShareAssetSnapshot[] = [];
  for (const asset of needDyn) {
    const snap = snapshotOf(asset, dynById.get(String(asset.dynamic_asset_data_id ?? '')));
    if (!snap) continue;
    if (shareAssetIssues(snap, accountId, '', '').length === 0) eligible.push(snap);
    if (eligible.length >= 100) break;
  }
  return { isLifetime, nextAssetId, nextPoolId, eligible, issuerListFailed: issued.failed };
}

export async function loadPoolShare(
  c: ChainClient,
  accountId: string,
  query: string,
  assetA?: string,
  assetB?: string,
): Promise<PoolShareInspect> {
  if (!/^1\.2\.\d+$/.test(accountId)) throw new Error('账户 ID 格式不正确');
  const q = query.trim();
  if (!q) return { asset: null, problems: [{ zh: '请输入资产符号或 ID', en: 'Enter an asset symbol or id' }] };
  let id = ASSET_ID.test(q) ? q : '';
  if (!id) {
    const [found] = await c.lookupAssetSymbols([q.toUpperCase()]);
    id = asId(found?.id, ASSET_ID) ?? '';
    if (!id) return { asset: null, problems: [{ zh: '链上没有这个资产', en: 'This asset does not exist on chain' }] };
  }
  const asset = await readSnapshot(c, id);
  if (!asset) return { asset: null, problems: [{ zh: '链上没有这个资产', en: 'This asset does not exist on chain' }] };
  return { asset, problems: shareAssetIssues(asset, accountId, assetA ?? '', assetB ?? '') };
}

export async function loadCreatedPool(
  c: ChainClient,
  shareAssetId?: string,
  symbol?: string,
): Promise<CreatedPoolLookup> {
  const readBound = async (id: string): Promise<CreatedPoolLookup | null> => {
    const snap = await readSnapshot(c, id);
    if (!snap) return null;
    return { shareAssetId: snap.id, poolId: snap.boundPoolId };
  };
  if (shareAssetId && ASSET_ID.test(shareAssetId)) {
    const hit = await readBound(shareAssetId);
    if (hit?.poolId) return hit;
    if (!symbol) return hit ?? { shareAssetId, poolId: null };
  }
  const sym = symbol?.trim().toUpperCase();
  if (sym) {
    const [found] = await c.lookupAssetSymbols([sym]);
    const id = asId(found?.id, ASSET_ID);
    if (id) {
      const hit = await readBound(id);
      if (hit) return hit;
    }
  }
  return { shareAssetId: shareAssetId && ASSET_ID.test(shareAssetId) ? shareAssetId : null, poolId: null };
}
