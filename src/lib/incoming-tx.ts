/**
 * Preserve a caller-supplied transaction for multi-party signing.
 *
 * The unsigned bytes must stay identical across signers: reference block,
 * expiration, operations (including fees) and extensions are never rewritten.
 * Signatures travel beside those bytes and are merged after this wallet signs.
 */
import {
  assertSignable, deserializeTransaction, normalizeOperations, serializeTransaction,
  type Operation, type Transaction,
} from './ops';
import { recoverPublicKey, signingDigest } from './tx';
import { publicKeyToString } from './keys';

const SIG_HEX = /^[0-9a-f]{130}$/i;
const ACCOUNT_ID = /^1\.2\.\d+$/;

export interface ParsedIncomingTx {
  tx: Transaction;
  bytes: Uint8Array;
  signatures: string[];
}

export interface LegacySignResult {
  txid: string;
  broadcasted: boolean;
  signed_transaction: Transaction;
}

export interface TransactionSignResult {
  signed: Transaction;
  /** Same object as `signed`. Existing pages read this field. */
  signed_transaction: Transaction;
  txid: string;
  addedSignatures: string[];
  weightSatisfied: boolean;
  broadcasted: boolean;
}

function asInt(value: unknown, label: string, min: number, max: number): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${label} 无效`);
  }
  return n;
}

function asExpiration(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('expiration 无效');
  const raw = value.trim();
  const iso = /Z$|[+-]\d{2}:\d{2}$/.test(raw) ? raw : `${raw}Z`;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) throw new Error('expiration 无效');
  return new Date(ms).toISOString().slice(0, 19);
}

function asSignatures(value: unknown): string[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error('signatures 必须是数组');
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string' || !SIG_HEX.test(item)) throw new Error('签名格式无效');
    const hex = item.toLowerCase();
    if (seen.has(hex)) continue;
    seen.add(hex);
    out.push(hex);
  }
  return out;
}

function feePresent(op: Operation): boolean {
  const fee = (op[1] as { fee?: { amount?: unknown; asset_id?: unknown } }).fee;
  return !!fee && fee.amount !== undefined && fee.amount !== null && String(fee.amount) !== '' && typeof fee.asset_id === 'string';
}

function assertFeesPreserved(ops: Operation[], depth = 0): void {
  if (depth > 3) throw new Error('提案嵌套过深');
  for (const op of ops) {
    if (!feePresent(op)) throw new Error('交易缺少手续费,不能改写原交易');
    const inner = (op[1] as { proposed_ops?: { op: Operation }[] }).proposed_ops;
    if (Array.isArray(inner)) assertFeesPreserved(inner.map((w) => w.op), depth + 1);
  }
}

/** True when the dApp asked to sign a complete transaction object. */
export function hasIncomingTransaction(params: unknown): boolean {
  return !!params && typeof params === 'object' && (params as { transaction?: unknown }).transaction != null;
}

/**
 * Validate and canonicalize a full transaction without filling fees, TaPoS or expiration.
 * Serialization drops signatures; they are returned separately for later merging.
 */
export function parseIncomingTransaction(raw: unknown, prefix = 'BTS'): ParsedIncomingTx {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('交易对象无效');
  const src = raw as Record<string, unknown>;
  const ref_block_num = asInt(src.ref_block_num, 'ref_block_num', 0, 0xffff);
  const ref_block_prefix = asInt(src.ref_block_prefix, 'ref_block_prefix', 0, 0xffffffff);
  const expiration = asExpiration(src.expiration);
  if (src.extensions != null && !Array.isArray(src.extensions)) throw new Error('extensions 必须是数组');
  const extensions = Array.isArray(src.extensions) ? src.extensions : [];
  const operations = normalizeOperations(src.operations);
  assertSignable(operations);
  assertFeesPreserved(operations);
  const signatures = asSignatures(src.signatures);
  const draft: Transaction = { ref_block_num, ref_block_prefix, expiration, operations, extensions };
  let bytes: Uint8Array;
  try {
    bytes = serializeTransaction(draft);
  } catch (e) {
    throw new Error(`交易结构无效:${(e as Error).message}`);
  }
  const tx = deserializeTransaction(bytes, prefix);
  if (tx.ref_block_num !== ref_block_num || tx.ref_block_prefix !== ref_block_prefix || tx.expiration !== expiration) {
    throw new Error('交易头字段无法按原样序列化');
  }
  return { tx, bytes, signatures };
}

/** Keep original signatures first, then append unseen new signatures. */
export function mergeSignatures(existing: readonly string[], added: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const sig of [...existing, ...added]) {
    const hex = String(sig).toLowerCase();
    if (!SIG_HEX.test(hex) || seen.has(hex)) continue;
    seen.add(hex);
    out.push(hex);
  }
  return out;
}

/** Recover public keys from compact signatures. Unreadable signatures are skipped. */
export function recoverSignaturePubs(
  chainId: string, txBytes: Uint8Array, signatures: readonly string[], prefix: string,
): string[] {
  const digest = signingDigest(chainId, txBytes);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const sig of signatures) {
    try {
      const hex = String(sig).toLowerCase();
      if (!SIG_HEX.test(hex)) continue;
      const bytes = new Uint8Array(hex.length / 2);
      for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      const pub = publicKeyToString(recoverPublicKey(digest, bytes), prefix);
      if (seen.has(pub)) continue;
      seen.add(pub);
      out.push(pub);
    } catch {
      /* ignore a signature that cannot be recovered */
    }
  }
  return out;
}

export function signaturesAdded(existing: readonly string[], merged: readonly string[]): string[] {
  const had = new Set(existing.map((s) => s.toLowerCase()));
  return merged.filter((s) => !had.has(s.toLowerCase()));
}

export function legacySignResult(txid: string, broadcasted: boolean, signed: Transaction): LegacySignResult {
  return { txid, broadcasted, signed_transaction: signed };
}

export function transactionSignResult(opts: {
  signed: Transaction;
  txid: string;
  addedSignatures: string[];
  weightSatisfied: boolean;
  broadcasted: boolean;
}): TransactionSignResult {
  const signed = opts.signed;
  return {
    signed,
    signed_transaction: signed,
    txid: opts.txid,
    addedSignatures: opts.addedSignatures,
    weightSatisfied: opts.weightSatisfied,
    broadcasted: opts.broadcasted,
  };
}

export function parseRequestedSigners(value: unknown): string[] | undefined {
  if (value == null) return undefined;
  if (!Array.isArray(value)) throw new Error('signers 必须是账户 id 数组');
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const id = String(item ?? '');
    if (!ACCOUNT_ID.test(id)) throw new Error(`签名账户 ID 无效 ${id}`);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

