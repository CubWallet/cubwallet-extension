/**
 * 登录：后端下发一次性随机数，页面用备注密钥签一段包含域名、账号、随机数和过期时间的文本。
 * 消息签名不能拿去当交易签名。
 */
import { apiUrl, p2pConfig } from './config';
import type { AuthChallenge, AuthSession } from './types';
import type { Provider, SignMessageResult } from './wallet';
import { signMessage } from './wallet';

export const SESSION_KEY = 'cwp2p.session.v2';

export function loginMessage(input: { domain: string; account: string; challenge: string; expiresAt: string }): string {
  return [
    'CubWallet P2P login',
    `domain: ${input.domain}`,
    `account: ${input.account}`,
    `nonce: ${input.challenge}`,
    `expires: ${input.expiresAt}`,
  ].join('\n');
}

export function actionMessage(input: { action: string; orderId?: string; amount?: string; account: string; extra?: string }): string {
  const lines = [
    'CubWallet P2P action',
    `action: ${input.action}`,
    `account: ${input.account}`,
  ];
  if (input.orderId) lines.push(`order: ${input.orderId}`);
  if (input.amount) lines.push(`amount: ${input.amount}`);
  if (input.extra) lines.push(`extra: ${input.extra}`);
  lines.push(`ts: ${Math.floor(Date.now() / 1000)}`);
  return lines.join('\n');
}

export async function requestChallenge(account: string, fetchFn: typeof fetch = fetch): Promise<AuthChallenge> {
  const res = await fetchFn(apiUrl('/auth/challenge'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ account }),
  });
  if (!res.ok) throw new Error(await readError(res, '无法获取登录随机数'));
  const body = await res.json() as AuthChallenge;
  if (!body?.challenge || body.expires_at == null || body.expires_at === '') throw new Error('登录随机数格式无效');
  return { ...body, expires_at: String(body.expires_at) };
}

export async function loginWithWallet(provider: Provider, account: string, fetchFn: typeof fetch = fetch): Promise<AuthSession> {
  const challenge = await requestChallenge(account, fetchFn);
  const domain = challenge.domain || (typeof location !== 'undefined' ? location.host : 'cubwallet.github.io');
  const message = loginMessage({ domain, account, challenge: challenge.challenge, expiresAt: String(challenge.expires_at) });
  const signed: SignMessageResult = await signMessage(provider, message, account);
  const res = await fetchFn(apiUrl('/auth/login'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      account,
      challenge: challenge.challenge,
      message,
      signature: signed.signature,
      pubkey: signed.pubkey,
    }),
  });
  if (!res.ok) throw new Error(await readError(res, '登录失败'));
  const session = await res.json() as AuthSession;
  if (!session?.token || !session.account) throw new Error('登录结果无效');
  saveSession(session);
  return session;
}

export function saveSession(session: AuthSession): void {
  try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch { /* 隐私模式忽略 */ }
}

export function loadSession(): AuthSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (!parsed?.token || !parsed.account) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearSession(): void {
  try { sessionStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
}

export function sessionMatches(session: AuthSession | null, account: string | null | undefined): boolean {
  return Boolean(session && account && session.account === account);
}

async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const body = await res.json() as { error?: string; message?: string };
    return body.error || body.message || `${fallback}（HTTP ${res.status}）`;
  } catch {
    return `${fallback}（HTTP ${res.status}）`;
  }
}

export { p2pConfig };
