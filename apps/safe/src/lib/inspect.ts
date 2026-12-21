import { cloneAuthority, type Authority } from '../../../../src/lib/authority';
import {
  collectAuthorityAccountIds, authoritySatisfied, authorityWeight, type ChainAuthMap,
} from '../../../../src/lib/multisig-sign';
import {
  mergeAuthorities, OPS_BY_ID, requiredAuthorities, type Operation, type Transaction,
} from '../../../../src/lib/ops';
import type { ChainAccountAuth } from '../../../../src/lib/sign-auth';
import { MAINNET_CHAIN_ID, recoverPubs, unsignedTxBytes } from './safe-tx';
import { getAccounts, getAssets, keyReferences, type ChainAccount } from './node';

export interface SignatureView {
  signature: string;
  pubkey: string | null;
  accounts: { id: string; name: string }[];
}

export interface AuthorityView {
  accountId: string;
  accountName: string;
  role: 'active' | 'owner';
  threshold: number;
  have: number;
  enough: boolean;
  members: { kind: 'key' | 'account'; id: string; name: string; weight: number; signed: boolean }[];
}

export interface InspectedTx {
  operations: { label: string; lines: string[] }[];
  signatures: SignatureView[];
  authorities: AuthorityView[];
  weightSatisfied: boolean;
}

const ACCOUNT_RE = /1\.2\.\d+/g;
const ASSET_RE = /1\.3\.\d+/g;

function collectIds(value: unknown, accounts: Set<string>, assets: Set<string>): void {
  if (typeof value === 'string') {
    for (const id of value.match(ACCOUNT_RE) ?? []) accounts.add(id);
    for (const id of value.match(ASSET_RE) ?? []) assets.add(id);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectIds(item, accounts, assets);
    return;
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value as Record<string, unknown>)) collectIds(item, accounts, assets);
  }
}

function show(value: unknown, names: Map<string, string>, assets: Map<string, { symbol: string; precision: number }>): string {
  if (typeof value === 'string' && names.has(value)) return `${names.get(value)}（${value}）`;
  if (typeof value === 'string' && assets.has(value)) return `${assets.get(value)!.symbol}（${value}）`;
  if (value && typeof value === 'object' && 'amount' in (value as object) && 'asset_id' in (value as object)) {
    const asset = value as { amount: unknown; asset_id: string };
    const info = assets.get(asset.asset_id);
    if (info) {
      const raw = BigInt(String(asset.amount));
      const scale = 10n ** BigInt(info.precision);
      const whole = raw / scale;
      const frac = (raw % scale).toString().padStart(info.precision, '0').replace(/0+$/, '');
      return `${whole}${frac ? `.${frac}` : ''} ${info.symbol}`;
    }
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function describeOp(op: Operation, names: Map<string, string>, assets: Map<string, { symbol: string; precision: number }>): { label: string; lines: string[] } {
  const def = OPS_BY_ID.get(op[0]);
  const label = def ? `${def.label}（${def.name}）` : `操作 ${op[0]}`;
  const lines: string[] = [];
  for (const [key, value] of Object.entries(op[1])) {
    if (key === 'extensions' && Array.isArray(value) && value.length === 0) continue;
    lines.push(`${key}：${show(value, names, assets)}`);
  }
  return { label, lines };
}

function asAuth(raw: ChainAccount['active'] | undefined): Authority {
  return cloneAuthority(raw);
}

export async function inspectTransaction(tx: Transaction): Promise<InspectedTx> {
  const ops = tx.operations as Operation[];
  const accountIds = new Set<string>();
  const assetIds = new Set<string>();
  collectIds(ops, accountIds, assetIds);

  const required = mergeAuthorities(ops.map((op) => requiredAuthorities(op)));
  const seeds = [
    ...required.active.map((id) => ({ id, role: 'active' as const })),
    ...required.owner.map((id) => ({ id, role: 'owner' as const })),
  ];

  const first = await getAccounts([...accountIds, ...required.active, ...required.owner]);
  const lookup = (id: string) => {
    const acc = first.get(id);
    return acc ? { active: asAuth(acc.active), owner: asAuth(acc.owner) } : null;
  };
  const nested = collectAuthorityAccountIds(seeds, lookup);
  const accounts = await getAccounts([...accountIds, ...nested]);
  const assets = await getAssets([...assetIds]);
  const names = new Map([...accounts.entries()].map(([id, acc]) => [id, acc.name]));
  const assetMap = new Map([...assets.entries()].map(([id, asset]) => [id, { symbol: asset.symbol, precision: asset.precision }]));

  const chain: ChainAuthMap = new Map([...accounts.entries()].map(([id, acc]) => [id, { active: asAuth(acc.active), owner: asAuth(acc.owner) } satisfies ChainAccountAuth]));
  const bytes = unsignedTxBytes(tx);
  const pubs = recoverPubs(MAINNET_CHAIN_ID, bytes, tx.signatures ?? []);
  const refs = await keyReferences(pubs).catch(() => new Map<string, string[]>());
  const refAccounts = await getAccounts([...refs.values()].flat());
  for (const [id, acc] of refAccounts) names.set(id, acc.name);

  const signatures: SignatureView[] = (tx.signatures ?? []).map((signature) => {
    const pubkey = recoverPubs(MAINNET_CHAIN_ID, bytes, [signature])[0] ?? null;
    const ids = pubkey ? (refs.get(pubkey) ?? []) : [];
    return {
      signature,
      pubkey,
      accounts: ids.map((id) => ({ id, name: names.get(id) ?? refAccounts.get(id)?.name ?? id })),
    };
  });

  const pubSet = new Set(pubs);
  const authorities: AuthorityView[] = [];
  for (const seed of seeds) {
    const acc = accounts.get(seed.id);
    const auth = seed.role === 'owner' ? asAuth(acc?.owner) : asAuth(acc?.active);
    const members: AuthorityView['members'] = [];
    for (const [pub, weight] of auth.key_auths) {
      members.push({ kind: 'key', id: pub, name: pub, weight, signed: pubSet.has(pub) });
    }
    for (const [id, weight] of auth.account_auths) {
      members.push({
        kind: 'account',
        id,
        name: names.get(id) ?? id,
        weight,
        signed: authoritySatisfied(id, seed.role, pubSet, chain),
      });
    }
    authorities.push({
      accountId: seed.id,
      accountName: names.get(seed.id) ?? seed.id,
      role: seed.role,
      threshold: auth.weight_threshold,
      have: authorityWeight(seed.id, seed.role, pubSet, chain),
      enough: authoritySatisfied(seed.id, seed.role, pubSet, chain),
      members,
    });
  }

  return {
    operations: ops.map((op) => describeOp(op, names, assetMap)),
    signatures,
    authorities,
    weightSatisfied: authorities.length > 0 && authorities.every((row) => row.enough),
  };
}

export function countdown(expiration: string, nowMs = Date.now()): string {
  const left = Date.parse(`${expiration}Z`) - nowMs;
  if (!Number.isFinite(left)) return '过期时间无效';
  if (left <= 0) return '已过期';
  const sec = Math.floor(left / 1000);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${h} 小时 ${m} 分 ${s} 秒`;
}
