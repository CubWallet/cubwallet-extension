/**
 * Classify who must sign each operation: this wallet, another account, or both.
 * Used by the active-only confirmation window.
 */
import { requiredAuthorities, type Operation } from './ops';

export type OpSignerSide = 'wallet' | 'other' | 'both';

const TEMP_ACCOUNT = '1.2.4';

export function classifyOpSigners(
  op: Operation,
  myAccounts: Iterable<string>,
  heldPubs: Iterable<string> = [],
): OpSignerSide {
  const mine = new Set([...myAccounts].filter(Boolean));
  const pubs = new Set([...heldPubs].filter(Boolean));
  const req = requiredAuthorities(op);
  const accounts = [...req.owner, ...req.active].filter((id) => id && id !== TEMP_ACCOUNT);
  const walletAccount = accounts.some((id) => mine.has(id));
  const otherAccount = accounts.some((id) => !mine.has(id));
  const walletKey = req.keys.some((k) => pubs.has(k));
  const otherKey = req.keys.some((k) => pubs.size > 0 && !pubs.has(k));
  const wallet = walletAccount || walletKey;
  const other = otherAccount || otherKey;
  if (wallet && other) return 'both';
  if (other) return 'other';
  return 'wallet';
}

export function opSignerLabel(side: OpSignerSide, lang: 'zh' | 'en' = 'zh'): string {
  if (side === 'wallet') return lang === 'en' ? 'Signed by this wallet' : '本钱包签名';
  if (side === 'other') return lang === 'en' ? 'Signed by another account' : '其他账户签名';
  return lang === 'en' ? 'This wallet signs; another account must also sign' : '本钱包签名，另需其他账户签名';
}
