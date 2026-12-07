/**
 * Wallet-native witness_create (op 20) and witness_update (op 21).
 * The fee payer is witness_account, which signs with active authority.
 * The block-signing key is pasted from the witness node.
 */
import { parsePublicKey } from './keys';
import { OPS_BY_NAME, type Operation } from './ops';

/** Chain rule: url.size() < GRAPHENE_MAX_URL_LENGTH (127). */
export const WITNESS_URL_MAX_BYTES = 126;

/** Graphene's default public key, used on-chain to mean "no block signing key". */
const NULL_SIGNING_KEY_BODY = '1111111111111111111111111111111114T1Anm';

const FEE = { amount: 0, asset_id: '1.3.0' };

export interface WitnessRecord {
  id: string;
  accountId: string;
  url: string;
  signingKey: string;
}

export function isWitnessOpName(name: string): name is 'witness_create' | 'witness_update' {
  return name === 'witness_create' || name === 'witness_update';
}

function urlBytes(s: string): number {
  return new TextEncoder().encode(s).length;
}

/** Trim and enforce the chain URL length. Empty is allowed only when `required` is false. */
export function normalizeWitnessUrl(raw: string, required: boolean): string {
  if (typeof raw !== 'string') throw new Error('见证人网址无效');
  const url = raw.trim();
  if (required && !url) throw new Error('见证人网址不能为空');
  if (/[\u0000-\u001f\u007f]/.test(url)) throw new Error('见证人网址包含无效字符');
  if (urlBytes(url) > WITNESS_URL_MAX_BYTES) throw new Error('见证人网址过长(最多 126 字节)');
  return url;
}

/** Accept a compressed public key whose prefix matches this network. */
export function assertSigningKey(raw: string, prefix: string): string {
  const key = String(raw ?? '').trim();
  if (!key) throw new Error('请填写出块签名公钥');
  if (!/^[A-Z]{2,8}$/.test(prefix)) throw new Error('见证人操作需要网络前缀');
  // 33 zero bytes: the chain's "no signing key". It is not a node key, and it is not a curve point.
  const shaped = /^([A-Z]{2,8})([1-9A-HJ-NP-Za-km-z]+)$/.exec(key);
  if (shaped && shaped[2] === NULL_SIGNING_KEY_BODY) {
    if (shaped[1] !== prefix) throw new Error(`出块签名公钥前缀应为 ${prefix}`);
    throw new Error('不能使用空的出块公钥');
  }
  let parsed: { prefix: string };
  try {
    parsed = parsePublicKey(key);
  } catch {
    throw new Error('出块签名公钥无效');
  }
  if (parsed.prefix !== prefix) throw new Error(`出块签名公钥前缀应为 ${prefix}`);
  return key;
}

function assertAccountId(id: string): void {
  if (!/^1\.2\.\d+$/.test(id)) throw new Error('账户 ID 格式不正确');
}

const CREATE_FIELDS = ['fee', 'witness_account', 'url', 'block_signing_key'];
const UPDATE_FIELDS = ['fee', 'witness', 'witness_account', 'new_url', 'new_signing_key'];

/** Shape check shared by the UI builders and the wallet allowlist. */
export function assertWitnessPayload(name: 'witness_create' | 'witness_update', data: Record<string, unknown>, prefix: string): void {
  const allowed = name === 'witness_create' ? CREATE_FIELDS : UPDATE_FIELDS;
  for (const key of Object.keys(data)) {
    if (!allowed.includes(key)) throw new Error(`见证人操作不接受字段 ${key}`);
  }
  if (name === 'witness_create') {
    if (data.url !== normalizeWitnessUrl(String(data.url ?? ''), true)) throw new Error('见证人网址无效');
    assertSigningKey(String(data.block_signing_key ?? ''), prefix);
    return;
  }
  if (!/^1\.6\.\d+$/.test(String(data.witness ?? ''))) throw new Error('见证人 ID 格式不正确');
  const hasUrl = Object.prototype.hasOwnProperty.call(data, 'new_url') && data.new_url != null;
  const hasKey = Object.prototype.hasOwnProperty.call(data, 'new_signing_key') && data.new_signing_key != null;
  if (!hasUrl && !hasKey) throw new Error('没有要修改的内容');
  if (hasUrl) {
    if (data.new_url !== normalizeWitnessUrl(String(data.new_url), false)) throw new Error('见证人网址无效');
  }
  if (hasKey) assertSigningKey(String(data.new_signing_key), prefix);
}

export function buildWitnessCreate(opts: { accountId: string; url: string; signingKey: string; prefix: string }): Operation {
  assertAccountId(opts.accountId);
  const url = normalizeWitnessUrl(opts.url, true);
  const block_signing_key = assertSigningKey(opts.signingKey, opts.prefix);
  const data = { fee: { ...FEE }, witness_account: opts.accountId, url, block_signing_key };
  assertWitnessPayload('witness_create', data, opts.prefix);
  return [OPS_BY_NAME.get('witness_create')!.id, data];
}

/**
 * Send only the fields that differ from the witness currently on chain.
 * `new_url` / `new_signing_key` are optional; an unchanged field is omitted.
 */
export function buildWitnessUpdate(opts: {
  accountId: string;
  witnessId: string;
  currentUrl: string;
  currentSigningKey: string;
  url: string;
  signingKey: string;
  prefix: string;
}): Operation {
  assertAccountId(opts.accountId);
  if (!/^1\.6\.\d+$/.test(opts.witnessId)) throw new Error('见证人 ID 格式不正确');
  const data: Record<string, unknown> = {
    fee: { ...FEE },
    witness: opts.witnessId,
    witness_account: opts.accountId,
  };
  const nextUrl = opts.url.trim();
  if (nextUrl !== opts.currentUrl.trim()) data.new_url = normalizeWitnessUrl(nextUrl, false);
  const nextKey = opts.signingKey.trim();
  if (nextKey !== opts.currentSigningKey.trim()) data.new_signing_key = assertSigningKey(nextKey, opts.prefix);
  assertWitnessPayload('witness_update', data, opts.prefix);
  return [OPS_BY_NAME.get('witness_update')!.id, data];
}

/** Map a `get_witness_by_account` result. `null` means this account is not a witness. */
export function witnessFromChain(raw: unknown, accountId: string): WitnessRecord | null {
  if (raw == null) return null;
  if (typeof raw !== 'object') throw new Error('见证人数据无效');
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? '');
  if (!/^1\.6\.\d+$/.test(id)) throw new Error('见证人数据无效');
  const owner = String(o.witness_account ?? '');
  if (owner !== accountId) throw new Error('见证人与当前账户不匹配');
  return {
    id,
    accountId: owner,
    url: typeof o.url === 'string' ? o.url : '',
    signingKey: typeof o.signing_key === 'string' ? o.signing_key : '',
  };
}
