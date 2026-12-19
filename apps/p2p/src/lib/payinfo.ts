/**
 * 收款信息：用订单聊天密钥做对称加密，聊天密钥再用双方备注公钥的 ECDH 封起来。
 * 页面拿不到备注私钥。window.bitshares 只有下面这些方法，没有加密或解密备注。
 */
import { decryptMemo, encryptMemo, randomNonce } from '../../../../src/lib/memo';
import { parsePublicKey, publicKeyFromPrivate, publicKeyToString } from '../../../../src/lib/keys';
import { sha256 } from '@noble/hashes/sha2.js';
import type { ChainOp } from './events';

export const WALLET_PAGE_METHODS = [
  'bts_chainId',
  'bts_accounts',
  'bts_requestAccounts',
  'bts_signTransaction',
  'bts_signAndBroadcast',
  'bts_signMessage',
] as const;

export const MEMO_UNAVAILABLE = '当前钱包没有 bts_memoCrypt，不能用备注私钥做 ECDH。请换用带这个接口的小熊钱包。这一页不会要求粘贴私钥。';

const chatKeys = new Map<string, Uint8Array>();

export function rememberChatKey(orderId: string, hex: string) {
  chatKeys.set(orderId, hexToBytes(hex));
}

export function rememberedChatKey(orderId: string): Uint8Array | undefined {
  return chatKeys.get(orderId);
}

export interface ChatKeyHit { time: number; payer: string; to: string; from_key: string; to_key: string; nonce: string; cipher: string }

/** 同一订单若几乎同时出现两把密钥，双方都用更早的那把；时间相同则按发送账户排序，结果稳定。 */
export function chatKeyPeer(hit: ChatKeyHit, me: string): string {
  return hit.payer === me ? hit.to_key : hit.from_key;
}

export function earliestPartyKey(records: readonly ChatKeyHit[], me: string, counterparty: string): ChatKeyHit | null {
  const mine = records.filter((item) => (item.payer === me || item.payer === counterparty) && (item.to === me || item.to === counterparty));
  return earliestChatKey(mine);
}

export function earliestChatKey(records: readonly ChatKeyHit[]): ChatKeyHit | null {
  if (!records.length) return null;
  return [...records].sort((a, b) => a.time - b.time || (a.payer < b.payer ? -1 : a.payer > b.payer ? 1 : 0))[0] ?? null;
}

export function packBody(kind: 'pay' | 'chat', text: string): string {
  return `${kind}\n${text}`;
}

export function unpackBody(text: string): { kind: 'pay' | 'chat'; text: string } {
  if (text.startsWith('pay\n')) return { kind: 'pay', text: text.slice(4) };
  if (text.startsWith('chat\n')) return { kind: 'chat', text: text.slice(5) };
  return { kind: 'chat', text };
}

/** 付款截止区块。用链头区块和链头时间，按 3 秒一块回推或前推。 */
export function deadlineBlock(headBlock: number, headTime: number, deadlineTime: number, interval = 3): number {
  if (!Number.isFinite(headBlock) || headBlock < 1) return 1;
  const steps = Math.round((deadlineTime - headTime) / interval);
  return Math.max(1, headBlock + steps);
}

export function chatKeyRecords(ops: readonly ChainOp[], orderId: string): ChatKeyHit[] {
  const out: ChatKeyHit[] = [];
  for (const op of ops) {
    if (op.op.type !== 'custom' || !op.op.data || typeof op.op.data !== 'object') continue;
    const data = op.op.data as { t?: unknown; o?: unknown; to?: unknown; from_key?: unknown; to_key?: unknown; nonce?: unknown; cipher?: unknown };
    if (data.t !== 'chat_key' || data.o !== orderId) continue;
    if (typeof data.to !== 'string' || typeof data.from_key !== 'string' || typeof data.to_key !== 'string' || typeof data.nonce !== 'string' || typeof data.cipher !== 'string') continue;
    out.push({ time: op.blockTime, payer: op.op.payer, to: data.to, from_key: data.from_key, to_key: data.to_key, nonce: data.nonce, cipher: data.cipher });
  }
  return out;
}

export interface PaymentMessage { time: number; payer: string; nonce: string; cipher: string }

export function paymentMessages(ops: readonly ChainOp[], orderId: string): PaymentMessage[] {
  const out: PaymentMessage[] = [];
  for (const op of ops) {
    if (op.op.type !== 'custom' || !op.op.data || typeof op.op.data !== 'object') continue;
    const data = op.op.data as { t?: unknown; o?: unknown; nonce?: unknown; cipher?: unknown };
    if (data.t !== 'msg' || data.o !== orderId || typeof data.nonce !== 'string' || typeof data.cipher !== 'string') continue;
    out.push({ time: op.blockTime, payer: op.op.payer, nonce: data.nonce, cipher: data.cipher });
  }
  return out;
}

/** 单元测试用。页面走 bts_memoCrypt，不把备注私钥交给这里。 */
export async function sealChatKey(priv: Uint8Array, toMemoPub: string, prefix = 'BTS'): Promise<{ from_key: string; to_key: string; nonce: string; cipher: string; chatKey: Uint8Array }> {
  const chatKey = crypto.getRandomValues(new Uint8Array(32));
  const from = publicKeyToString(publicKeyFromPrivate(priv), prefix);
  const nonce = randomNonce();
  const ct = await encryptMemo(priv, parsePublicKey(toMemoPub).bytes, nonce, bytesToHex(chatKey));
  return { from_key: from, to_key: toMemoPub, nonce, cipher: toBase64(ct), chatKey };
}

export async function openChatKey(priv: Uint8Array, fromMemoPub: string, nonce: string, cipher: string): Promise<Uint8Array> {
  const text = await decryptMemo(priv, parsePublicKey(fromMemoPub).bytes, nonce, fromBase64(cipher));
  if (!/^[0-9a-f]{64}$/i.test(text)) throw new Error('聊天密钥格式不正确');
  return hexToBytes(text);
}

export async function sealText(chatKey: Uint8Array, text: string): Promise<{ nonce: string; cipher: string }> {
  if (chatKey.length !== 32) throw new Error('聊天密钥长度不正确');
  const nonce = randomNonce();
  const iv = sha256(new TextEncoder().encode(nonce)).slice(0, 16);
  const msg = new TextEncoder().encode(text);
  const payload = concat(sha256(msg).slice(0, 4), msg);
  const key = await crypto.subtle.importKey('raw', copy(chatKey), { name: 'AES-CBC' }, false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: copy(iv) }, key, copy(payload)));
  return { nonce, cipher: toBase64(ct) };
}

export async function openText(chatKey: Uint8Array, nonce: string, cipher: string): Promise<string> {
  const iv = sha256(new TextEncoder().encode(nonce)).slice(0, 16);
  const key = await crypto.subtle.importKey('raw', copy(chatKey), { name: 'AES-CBC' }, false, ['decrypt']);
  const pt = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv: copy(iv) }, key, copy(fromBase64(cipher))));
  if (pt.length < 4) throw new Error('密文太短');
  const msg = pt.slice(4);
  const sum = sha256(msg).slice(0, 4);
  if (sum[0] !== pt[0] || sum[1] !== pt[1] || sum[2] !== pt[2] || sum[3] !== pt[3]) throw new Error('密文校验失败');
  return new TextDecoder().decode(msg);
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function copy(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

function fromBase64(text: string): Uint8Array {
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
