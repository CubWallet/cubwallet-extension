/**
 * BitShares 多签队列用的交易字节、摘要和签名校验。
 *
 * 节点 get_transaction_hex 返回的是已签名交易：未签名字段后面跟着签名数组。
 * 没有签名时末尾是一个 00 字节。签名摘要必须是
 * sha256(chain_id + 不含签名数组的交易序列化字节)。
 * 若把这个 00 算进摘要，恢复出的公钥会错，广播时节点会报 missing required active authority。
 */
import { bytesToHex, hexToBytes } from '../../../../src/lib/bytes';
import { mergeSignatures, parseIncomingTransaction, recoverSignaturePubs } from '../../../../src/lib/incoming-tx';
import { publicKeyToString } from '../../../../src/lib/keys';
import {
  deserializeTransaction, serializeTransaction, signedTransactionT, type Transaction,
} from '../../../../src/lib/ops';
import { Reader } from '../../../../src/lib/serializer';
import { isCanonical, recoverPublicKey, signingDigest, transactionId } from '../../../../src/lib/tx';

export const MAINNET_CHAIN_ID = '4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8';
export const SIG_HEX = /^[0-9a-f]{130}$/i;
export const ACCOUNT_ID = /^1\.2\.\d+$/;
/** 链上 maximum_time_until_expiration 常见为 1 天。 */
export const CHAIN_MAX_EXPIRATION_SEC = 86400;
/** 默认 50 分钟，给构造和传播留出余量，避免超过钱包 1 小时上限。 */
export const DEFAULT_EXPIRATION_SEC = 3000;
/** 链上允许的较长过期时间，仅作为可选项。 */
export const LONG_EXPIRATION_SEC = 85800;
/** 小熊钱包当前拒绝签署距链头超过 1 小时的交易。 */
export const WALLET_MAX_EXPIRATION_SEC = 3600;

export interface QueueTransaction extends Transaction {
  signatures: string[];
}

export interface ParsedQueueTx {
  tx: QueueTransaction;
  bytes: Uint8Array;
  txid: string;
}

/** 未签名交易字节。serializeTransaction 会丢掉 signatures，不会带上空签名数组的 00。 */
export function unsignedTxBytes(tx: Transaction): Uint8Array {
  return serializeTransaction(tx);
}

/**
 * 从节点 get_transaction_hex 的结果取出未签名字节。
 * 先按 signed_transaction 读完签名数组，再只序列化交易头和操作。
 */
export function unsignedBytesFromNodeHex(hex: string, prefix = 'BTS'): Uint8Array {
  const raw = hexToBytes(String(hex ?? '').trim());
  const reader = new Reader(raw, prefix);
  const signed = signedTransactionT.read(reader) as Transaction;
  reader.assertDone();
  return serializeTransaction(signed);
}

/** 错误算法：把节点十六进制整段（含签名数组）拿去算摘要。仅用于对照测试。 */
export function digestIncludingSignatureArray(chainId: string, nodeHex: string): Uint8Array {
  return signingDigest(chainId, hexToBytes(nodeHex));
}

export function signingDigestForTx(chainId: string, tx: Transaction): Uint8Array {
  return signingDigest(chainId, unsignedTxBytes(tx));
}

export function txidOf(tx: Transaction): string {
  return transactionId(unsignedTxBytes(tx));
}

export function parseQueueTransaction(raw: unknown, prefix = 'BTS'): ParsedQueueTx {
  const parsed = parseIncomingTransaction(raw, prefix);
  const tx: QueueTransaction = { ...parsed.tx, signatures: parsed.signatures };
  return { tx, bytes: parsed.bytes, txid: transactionId(parsed.bytes) };
}

export function recoverPubs(chainId: string, bytes: Uint8Array, signatures: readonly string[], prefix = 'BTS'): string[] {
  return recoverSignaturePubs(chainId, bytes, signatures, prefix);
}

/** 每条签名都必须能按正确摘要恢复出公钥，且满足 graphene 的 canonical 规则。 */
export function assertSignaturesRecoverable(
  chainId: string, bytes: Uint8Array, signatures: readonly string[], prefix = 'BTS',
): string[] {
  const digest = signingDigest(chainId, bytes);
  const pubs: string[] = [];
  for (const sig of signatures) {
    const hex = String(sig).toLowerCase();
    if (!SIG_HEX.test(hex)) throw new Error('签名格式无效');
    const raw = hexToBytes(hex);
    if (!isCanonical(raw)) throw new Error('签名不是 canonical 格式');
    try {
      pubs.push(publicKeyToString(recoverPublicKey(digest, raw), prefix));
    } catch {
      throw new Error('签名无法恢复出公钥');
    }
  }
  return pubs;
}

export function sameUnsignedFields(a: Transaction, b: Transaction): boolean {
  return bytesToHex(unsignedTxBytes(a)) === bytesToHex(unsignedTxBytes(b));
}

export function mergeQueueSignatures(existing: readonly string[], added: readonly string[]): string[] {
  return mergeSignatures(existing, added);
}

export function signedJson(tx: Transaction, signatures: readonly string[]): QueueTransaction {
  return {
    ref_block_num: tx.ref_block_num,
    ref_block_prefix: tx.ref_block_prefix,
    expiration: tx.expiration,
    operations: tx.operations,
    extensions: tx.extensions ?? [],
    signatures: [...signatures],
  };
}

export function parseChainTimeMs(value: string): number {
  const raw = String(value ?? '').trim();
  const iso = /Z$|[+-]\d{2}:\d{2}$/.test(raw) ? raw : `${raw}Z`;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) throw new Error('时间无效');
  return ms;
}

export function isExpired(expiration: string, nowMs = Date.now()): boolean {
  return parseChainTimeMs(expiration) <= nowMs;
}

/** 剩余有效期超过钱包当前允许的 1 小时。 */
export function exceedsWalletExpiration(expiration: string, nowMs = Date.now()): boolean {
  return parseChainTimeMs(expiration) - nowMs > WALLET_MAX_EXPIRATION_SEC * 1000;
}

/** 过期时间必须在未来，且不超过链上常见的 1 天上限（另留 5 分钟时钟偏差）。 */
export function assertExpirationWindow(expiration: string, nowMs = Date.now()): void {
  const exp = parseChainTimeMs(expiration);
  if (exp <= nowMs) throw new Error('交易已过期');
  if (exp - nowMs > (CHAIN_MAX_EXPIRATION_SEC + 300) * 1000) {
    throw new Error('过期时间超过链上允许的 1 天上限');
  }
}

export function expirationFromHead(headTime: string, seconds: number): string {
  if (!Number.isInteger(seconds) || seconds < 30) throw new Error('过期秒数无效');
  if (seconds > CHAIN_MAX_EXPIRATION_SEC) throw new Error('过期时间超过链上允许的 1 天上限');
  const ms = parseChainTimeMs(headTime) + seconds * 1000;
  return new Date(ms).toISOString().slice(0, 19);
}

/** TaPoS：ref_block_num 是块高的低 16 位，ref_block_prefix 是块 ID 第 4–7 字节的小端整数。 */
export function taposFromHead(headBlockNumber: number, headBlockId: string): { ref_block_num: number; ref_block_prefix: number } {
  if (!Number.isInteger(headBlockNumber) || headBlockNumber < 0) throw new Error('区块高度无效');
  const id = String(headBlockId ?? '').trim();
  if (!/^[0-9a-fA-F]{40}$/.test(id)) throw new Error('区块 ID 无效');
  const bytes = hexToBytes(id);
  const prefix = (bytes[4]! | (bytes[5]! << 8) | (bytes[6]! << 16) | (bytes[7]! << 24)) >>> 0;
  return { ref_block_num: headBlockNumber & 0xffff, ref_block_prefix: prefix };
}

export function decodeUnsigned(bytes: Uint8Array, prefix = 'BTS'): Transaction {
  return deserializeTransaction(bytes, prefix);
}
