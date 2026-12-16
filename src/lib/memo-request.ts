/**
 * dApp 请求 `bts_memoCrypt` 时的参数校验。
 * 只检查形状。真正的 ECDH 在后台用备注私钥完成，私钥不进入这个对象。
 */
export type MemoAction = 'encrypt' | 'decrypt' | 'sealChatKey' | 'openChatKey';

export interface MemoRequest {
  action: MemoAction;
  accountId: string;
  /** 加密给这个账户，或解密时对方的备注公钥。 */
  peer: string;
  purpose: string;
  text?: string;
  nonce?: string;
  cipher?: string;
}

const ACCOUNT = /^1\.2\.\d+$/;
const PUB = /^[A-Z]{2,8}[1-9A-HJ-NP-Za-km-z]{40,60}$/;
const ACTIONS = new Set<MemoAction>(['encrypt', 'decrypt', 'sealChatKey', 'openChatKey']);

export function parseMemoRequest(params: unknown, permitted: readonly { id: string; name: string }[]): MemoRequest & { accountName: string } {
  if (!permitted.length) throw new Error('未授权:请先调用 bts_requestAccounts');
  if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error('参数必须是对象');
  const raw = params as Record<string, unknown>;
  if (!ACTIONS.has(raw.action as MemoAction)) throw new Error('action 必须是 encrypt、decrypt、sealChatKey 或 openChatKey');
  const action = raw.action as MemoAction;
  const account = typeof raw.account === 'string' && raw.account ? raw.account : permitted[0]!.id;
  if (!ACCOUNT.test(account)) throw new Error('account 必须是 1.2.x');
  const hit = permitted.find((item) => item.id === account);
  if (!hit) throw new Error(`账户 ${account} 未授权给此站点`);
  const purpose = typeof raw.purpose === 'string' ? raw.purpose.trim() : '';
  if (!purpose || purpose.length > 120) throw new Error('purpose 要说明用途，最长 120 字');
  const peer = typeof raw.peer === 'string' ? raw.peer.trim() : '';
  if (action === 'encrypt' || action === 'sealChatKey') {
    if (!ACCOUNT.test(peer)) throw new Error('peer 必须是对方账户 1.2.x');
  } else if (!PUB.test(peer)) throw new Error('peer 必须是对方的备注公钥');
  const req: MemoRequest & { accountName: string } = { action, accountId: account, accountName: hit.name, peer, purpose };
  if (action === 'encrypt') {
    if (typeof raw.text !== 'string' || !raw.text.trim() || raw.text.length > 4000) throw new Error('text 要是 1 到 4000 字的明文');
    req.text = raw.text;
  }
  if (action === 'decrypt' || action === 'openChatKey') {
    if (typeof raw.nonce !== 'string' || !/^[A-Za-z0-9+/=_-]{1,128}$/.test(raw.nonce)) throw new Error('nonce 格式不正确');
    if (typeof raw.cipher !== 'string' || !/^[A-Za-z0-9+/=]{4,12000}$/.test(raw.cipher)) throw new Error('cipher 必须是 base64');
    req.nonce = raw.nonce;
    req.cipher = raw.cipher;
  }
  return req;
}
