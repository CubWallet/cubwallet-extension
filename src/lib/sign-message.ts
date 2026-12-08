/**
 * dApp message signatures (`bts_signMessage`).
 *
 * The digest is sha256(message bytes). That is the same preimage bitsharesjs
 * `Signature.signBuffer` / `Signature.sign` hash before they produce a 65-byte
 * graphene compact signature (130 hex chars, no `0x`). A dApp verifies with:
 *
 *   Signature.fromHex(signature).verifyBuffer(Buffer.from(bytes, 'hex'), publicKey)
 *
 * and checks `pubkey` against the account's current `options.memo_key`.
 *
 * The memo key signs, not the active or owner key. A transaction signature is
 * sign(sha256(chainId || serializedTx)) from an authority key. Signing arbitrary
 * bytes with the active key would let a site pass chainId || tx as the message
 * and receive a signature it can broadcast. The memo key is not an authority,
 * unless the account reused that same public key in active or owner — the
 * confirm window warns in that case. Bytes that start with a known chain id
 * are refused as well. Owner-vault keys are never selected.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, equalBytes, fromUtf8, hexToBytes, utf8, wipe } from './bytes';
import { publicKeyFromPrivate, publicKeyToString, type KeyRole } from './keys';
import { recoverPublicKey, signDigest } from './tx';

export const MAX_MESSAGE_BYTES = 8192;
export const TEXT_PREVIEW_CHARS = 240;
export const HEX_PREVIEW_BYTES = 32;

export type MessageEncoding = 'utf8' | 'hex';
export type DappLang = 'zh' | 'en';

/** One error the dApp sees. `error.message` is the sentence for the wallet language. */
export interface DappPhrase {
  zh: string;
  en: string;
}

export function dappText(lang: DappLang | undefined, p: DappPhrase): string {
  return lang === 'en' ? p.en : p.zh;
}

export const MSG = {
  params: { zh: 'params 必须是对象', en: 'params must be an object' },
  messageType: { zh: '消息必须是字符串', en: 'message must be a string' },
  messageEmpty: { zh: '消息不能为空', en: 'The message is empty' },
  encoding: { zh: 'encoding 只能是 utf8 或 hex', en: 'encoding must be utf8 or hex' },
  hex: { zh: '消息不是有效的十六进制', en: 'The message is not valid hex' },
  tooLong: { zh: `消息过长(最多 ${MAX_MESSAGE_BYTES} 字节)`, en: `The message is too long (at most ${MAX_MESSAGE_BYTES} bytes)` },
  looksLikeTx: {
    zh: '该内容以 chain_id 开头,看起来是一笔交易,消息签名已拒绝。请改用 bts_signTransaction',
    en: 'This content starts with a chain id and looks like a transaction. Message signing was refused. Use bts_signTransaction',
  },
  unauthorized: { zh: '未授权:请先调用 bts_requestAccounts', en: 'Not authorized: call bts_requestAccounts first' },
  accountId: { zh: 'account 必须是账户 id(1.2.x)', en: 'account must be an account id (1.2.x)' },
  unlock: { zh: '请先解锁', en: 'Unlock the wallet first' },
  chainAccount: { zh: '链上没有该账户', en: 'This account does not exist on chain' },
  chainMemo: { zh: '链上账户没有备注公钥,无法签名消息', en: 'This account has no memo public key on chain, so a message cannot be signed' },
  memoChanged: { zh: '链上备注公钥已变化,请重新发起签名', en: 'The on-chain memo public key changed. Start the signature request again' },
  node: { zh: '无法连接节点以核对备注公钥', en: 'Could not reach a node to check the memo key' },
  /** Shared by every approval window, not only message signing. */
  rejected: { zh: '用户拒绝了请求', en: 'The user rejected the request' },
  closed: { zh: '用户关闭了确认窗口', en: 'The user closed the confirmation window' },
} as const;

/** Chinese sentences. Kept so callers and tests can match the zh form. */
export const MSG_ERR = {
  params: MSG.params.zh,
  messageType: MSG.messageType.zh,
  messageEmpty: MSG.messageEmpty.zh,
  encoding: MSG.encoding.zh,
  hex: MSG.hex.zh,
  tooLong: MSG.tooLong.zh,
  looksLikeTx: MSG.looksLikeTx.zh,
  unauthorized: MSG.unauthorized.zh,
  accountId: MSG.accountId.zh,
  unlock: MSG.unlock.zh,
  chainAccount: MSG.chainAccount.zh,
  chainMemo: MSG.chainMemo.zh,
  memoChanged: MSG.memoChanged.zh,
  node: MSG.node.zh,
} as const;

export const NODE_MEMO_BLOCK: DappPhrase = MSG.node;

const ACCOUNT_ID = /^1\.2\.\d+$/;

export function accountNotPermittedPhrase(id: string): DappPhrase {
  return { zh: `账户 ${id} 未授权给此站点`, en: `Account ${id} is not authorized for this site` };
}
export function accountNoKeyPhrase(id: string): DappPhrase {
  return { zh: `账户 ${id} 在钱包中没有私钥`, en: `Account ${id} has no private key in this wallet` };
}
export function watchOnlyPhrase(id: string): DappPhrase {
  return {
    zh: `账户 ${id} 是观察账户,没有私钥,不能签名消息`,
    en: `Account ${id} is watch-only and has no private key, so it cannot sign a message`,
  };
}
export function missingMemoPhrase(name: string): DappPhrase {
  return {
    zh: `本钱包没有账户 ${name} 当前的备注(memo)私钥,无法签名消息`,
    en: `This wallet does not have the current memo private key for ${name}, so it cannot sign the message`,
  };
}
export function accountNotPermitted(id: string): string {
  return accountNotPermittedPhrase(id).zh;
}
export function accountNoKey(id: string): string {
  return accountNoKeyPhrase(id).zh;
}
export function watchOnlyMessage(id: string): string {
  return watchOnlyPhrase(id).zh;
}
export function missingMemoKey(name: string): string {
  return missingMemoPhrase(name).zh;
}

export interface PreparedSignMessage {
  account: { id: string; name: string };
  encoding: MessageEncoding;
  /** The message string the dApp submitted, unchanged. */
  raw: string;
  /** Exact bytes that will be hashed. */
  bytes: Uint8Array;
  /** Printable UTF-8, or null when the UI must show hex. */
  text: string | null;
  showHex: boolean;
  binary: boolean;
}

export interface MessageKeyCheck {
  unlocked: boolean;
  stillPermitted: boolean;
  accountId: string;
  accountName: string;
  missingWalletAccount: boolean;
  watchOnly: boolean;
  chainAccountFound: boolean;
  chainMemoPub: string;
  expectedPub: string;
  hasMemoPrivateKey: boolean;
}

export function messageSignBlock(c: MessageKeyCheck): DappPhrase | null {
  if (!c.unlocked) return MSG.unlock;
  if (!c.stillPermitted) return accountNotPermittedPhrase(c.accountId);
  if (c.missingWalletAccount) return accountNoKeyPhrase(c.accountId);
  if (c.watchOnly) return watchOnlyPhrase(c.accountId);
  if (!c.chainAccountFound) return MSG.chainAccount;
  if (!c.chainMemoPub) return MSG.chainMemo;
  if (c.chainMemoPub !== c.expectedPub) return MSG.memoChanged;
  if (!c.hasMemoPrivateKey) return missingMemoPhrase(c.accountName);
  return null;
}

/** True when the bytes are chainId || something, i.e. a transaction signing preimage. */
export function looksLikeTransactionPreimage(bytes: Uint8Array, chainIds: readonly string[]): boolean {
  if (bytes.length <= 32) return false;
  const head = bytesToHex(bytes.subarray(0, 32));
  return chainIds.some((id) => id.toLowerCase() === head);
}

function isSafeText(s: string): boolean {
  for (let i = 0; i < s.length;) {
    const c = s.codePointAt(i)!;
    i += c > 0xffff ? 2 : 1;
    if (c === 0x09 || c === 0x0a || c === 0x0d) continue;
    if (c < 0x20 || c === 0x7f) return false;
    if (c >= 0x200b && c <= 0x200f) return false;
    if (c >= 0x202a && c <= 0x202e) return false;
    if (c >= 0x2066 && c <= 0x2069) return false;
    if (c === 0xfeff) return false;
  }
  return true;
}

export function describeMessage(bytes: Uint8Array, encoding: MessageEncoding): { text: string | null; showHex: boolean; binary: boolean } {
  if (encoding === 'hex') return { text: null, showHex: true, binary: true };
  try {
    const text = fromUtf8(bytes);
    if (!isSafeText(text)) return { text: null, showHex: true, binary: true };
    return { text, showHex: false, binary: false };
  } catch {
    return { text: null, showHex: true, binary: true };
  }
}

function fail(lang: DappLang, p: DappPhrase): never {
  throw new Error(dappText(lang, p));
}

function parseMessageFields(params: Record<string, unknown>, chainIds: readonly string[], lang: DappLang): { encoding: MessageEncoding; raw: string; bytes: Uint8Array } {
  if (typeof params.message !== 'string') fail(lang, MSG.messageType);
  if (params.message.length === 0) fail(lang, MSG.messageEmpty);
  const encoding = params.encoding === undefined ? 'utf8' : params.encoding;
  if (encoding !== 'utf8' && encoding !== 'hex') fail(lang, MSG.encoding);
  let bytes: Uint8Array;
  if (encoding === 'utf8') {
    bytes = utf8(params.message);
  } else {
    if (!/^[0-9a-fA-F]+$/.test(params.message) || params.message.length % 2 !== 0) fail(lang, MSG.hex);
    bytes = hexToBytes(params.message);
  }
  if (bytes.length === 0) fail(lang, MSG.messageEmpty);
  if (bytes.length > MAX_MESSAGE_BYTES) fail(lang, MSG.tooLong);
  if (looksLikeTransactionPreimage(bytes, chainIds)) fail(lang, MSG.looksLikeTx);
  return { encoding, raw: params.message, bytes };
}

export function selectMessageAccount(
  permitted: readonly { id: string; name: string }[],
  account: unknown,
  lang: DappLang = 'zh',
): { id: string; name: string } {
  if (!permitted.length) fail(lang, MSG.unauthorized);
  if (account === undefined || account === null || account === '') return { id: permitted[0]!.id, name: permitted[0]!.name };
  if (typeof account !== 'string' || !ACCOUNT_ID.test(account)) fail(lang, MSG.accountId);
  const hit = permitted.find((a) => a.id === account);
  if (!hit) fail(lang, accountNotPermittedPhrase(account));
  return { id: hit.id, name: hit.name };
}

/**
 * Validate a `bts_signMessage` request before any popup.
 * Does not require the wallet to be unlocked: a locked wallet still opens the
 * confirm window, which asks for the password and then continues.
 */
export function beginSignMessageRequest(input: {
  params: unknown;
  permitted: readonly { id: string; name: string }[];
  walletAccounts: readonly { id: string; name: string; watchOnly: boolean }[];
  chainIds: readonly string[];
  /** Wallet UI language. Defaults to Chinese so existing callers keep the zh sentence. */
  lang?: DappLang;
}): PreparedSignMessage {
  const lang: DappLang = input.lang === 'en' ? 'en' : 'zh';
  if (!input.permitted.length) fail(lang, MSG.unauthorized);
  if (input.params == null || typeof input.params !== 'object' || Array.isArray(input.params)) {
    fail(lang, MSG.params);
  }
  const params = input.params as Record<string, unknown>;
  const parsed = parseMessageFields(params, input.chainIds, lang);
  const account = selectMessageAccount(input.permitted, params.account, lang);
  const wallet = input.walletAccounts.find((a) => a.id === account.id);
  if (!wallet) fail(lang, accountNoKeyPhrase(account.id));
  if (wallet.watchOnly) fail(lang, watchOnlyPhrase(account.id));
  const preview = describeMessage(parsed.bytes, parsed.encoding);
  return {
    account: { id: account.id, name: wallet.name || account.name },
    encoding: parsed.encoding,
    raw: parsed.raw,
    bytes: parsed.bytes,
    text: preview.text,
    showHex: preview.showHex,
    binary: preview.binary,
  };
}

export function keyAuthPubs(auths: unknown): string[] {
  if (!Array.isArray(auths)) return [];
  const out: string[] = [];
  for (const row of auths) {
    if (Array.isArray(row) && typeof row[0] === 'string') out.push(row[0]);
  }
  return out;
}

export function memoKeyAlsoAuthority(memoPub: string, activePubs: readonly string[], ownerPubs: readonly string[]): boolean {
  return activePubs.includes(memoPub) || ownerPubs.includes(memoPub);
}

export function messageDigest(message: Uint8Array): Uint8Array {
  return sha256(message);
}

/** 130-char hex graphene compact signature over sha256(message). */
export function signMessageBytes(message: Uint8Array, priv: Uint8Array): string {
  return bytesToHex(signDigest(messageDigest(message), priv));
}

export function verifyMessageSignature(message: Uint8Array, signatureHex: string, pub: Uint8Array): boolean {
  let sig: Uint8Array;
  try {
    sig = hexToBytes(signatureHex);
  } catch {
    return false;
  }
  if (sig.length !== 65) return false;
  try {
    return equalBytes(recoverPublicKey(messageDigest(message), sig), pub);
  } catch {
    return false;
  }
}

/**
 * Private key whose derived public key is the account's current memo key.
 * Owner-role material is skipped even if the public key matches.
 * Caller must wipe the returned bytes.
 */
export function findMemoPrivateKey(
  keys: readonly { role: KeyRole; privHex: string }[],
  memoPub: string,
  prefix: string,
): Uint8Array | null {
  for (const k of keys) {
    if (k.role === 'owner') continue;
    let priv: Uint8Array | undefined;
    try {
      priv = hexToBytes(k.privHex);
      if (priv.length !== 32) continue;
      if (publicKeyToString(publicKeyFromPrivate(priv), prefix) === memoPub) {
        const found = priv;
        priv = undefined;
        return found;
      }
    } catch {
      /* unreadable key */
    } finally {
      if (priv) wipe(priv);
    }
  }
  return null;
}

export function formatHex(hex: string): string {
  const lower = hex.toLowerCase();
  const parts: string[] = [];
  for (let i = 0; i < lower.length; i += 2) parts.push(lower.slice(i, i + 2));
  return parts.join(' ');
}

export interface SignedMessage {
  account: { id: string; name: string };
  role: 'memo';
  pubkey: string;
  encoding: MessageEncoding;
  message: string;
  /** Lowercase hex of the bytes that were hashed, no 0x prefix. */
  bytes: string;
  /** 130 hex chars, graphene compact, no 0x prefix. */
  signature: string;
}
