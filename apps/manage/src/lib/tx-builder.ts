/**
 * Advanced transaction builder: templates, JSON import/export and local validation.
 */
import { ALL_OPS, OPS_BY_NAME, SUPPORTED_OPS, normalizeOperations, type Operation } from '../../../../src/lib/ops';
import { namedOp, FEE, type NamedOp } from './wallet';

export const TX_TEMPLATES: Array<{ name: string; zh: string; en: string; body: Record<string, unknown> }> = [
  { name: 'transfer', zh: '转账', en: 'Transfer', body: { fee: FEE, from: '1.2.0', to: '1.2.1', amount: { amount: '1', asset_id: '1.3.0' }, extensions: [] } },
  { name: 'limit_order_create', zh: '挂单', en: 'Limit order', body: { fee: FEE, seller: '1.2.0', amount_to_sell: { amount: '1', asset_id: '1.3.0' }, min_to_receive: { amount: '1', asset_id: '1.3.1' }, expiration: '2106-02-07T06:28:15', fill_or_kill: false, extensions: {} } },
  { name: 'limit_order_cancel', zh: '撤单', en: 'Cancel order', body: { fee: FEE, fee_paying_account: '1.2.0', order: '1.7.0', extensions: [] } },
  { name: 'asset_issue', zh: '发行资产', en: 'Issue asset', body: { fee: FEE, issuer: '1.2.0', asset_to_issue: { amount: '1', asset_id: '1.3.1' }, issue_to_account: '1.2.1', extensions: [] } },
  { name: 'custom', zh: '自定义存储', en: 'Custom storage', body: { fee: FEE, payer: '1.2.0', required_auths: [], id: 0, data: '' } },
];

export function supportedOpNames(): string[] {
  return SUPPORTED_OPS.map((d) => d.name);
}

export function allOpNames(): string[] {
  return ALL_OPS.map((d) => d.name);
}

export interface BuiltOp {
  name: string;
  json: string;
}

export function emptyOp(name = 'transfer'): BuiltOp {
  const tpl = TX_TEMPLATES.find((t) => t.name === name);
  const def = OPS_BY_NAME.get(name);
  if (!def) throw new Error(`未知操作 ${name}`);
  if (def.virtual) throw new Error('虚拟操作不能签名');
  return { name, json: JSON.stringify(tpl?.body ?? { fee: FEE, extensions: [] }, null, 2) };
}

export function parseOpJson(name: string, json: string): NamedOp {
  const def = OPS_BY_NAME.get(name);
  if (!def) throw new Error(`操作名不存在：${name}`);
  if (def.virtual) throw new Error(`虚拟操作不能提交：${name}`);
  let data: unknown;
  try { data = JSON.parse(json); } catch { throw new Error(`${name} 的 JSON 无法解析`); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${name} 的 JSON 必须是对象`);
  return [name, data as Record<string, unknown>];
}

export function validateOps(ops: BuiltOp[]): { ok: true; named: NamedOp[] } | { ok: false; error: string; index: number } {
  const named: NamedOp[] = [];
  for (let i = 0; i < ops.length; i++) {
    try {
      named.push(parseOpJson(ops[i]!.name, ops[i]!.json));
    } catch (e) {
      return { ok: false, error: (e as Error).message, index: i };
    }
  }
  try {
    normalizeOperations(named);
  } catch (e) {
    return { ok: false, error: (e as Error).message, index: 0 };
  }
  return { ok: true, named };
}

export function exportTxJson(ops: BuiltOp[]): string {
  const check = validateOps(ops);
  if (!check.ok) throw new Error(check.error);
  return JSON.stringify({ operations: check.named }, null, 2);
}

export function importTxJson(text: string): BuiltOp[] {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error('交易 JSON 无法解析'); }
  const raw = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { operations?: unknown }).operations) ? (parsed as { operations: unknown[] }).operations : null);
  if (!raw) throw new Error('交易 JSON 需要 operations 数组');
  const normalized = normalizeOperations(raw);
  return normalized.map((op: Operation) => {
    const named = namedOp(op);
    return { name: named[0], json: JSON.stringify(named[1], null, 2) };
  });
}

export function moveOp(ops: BuiltOp[], index: number, dir: -1 | 1): BuiltOp[] {
  const next = [...ops];
  const target = index + dir;
  if (index < 0 || index >= next.length || target < 0 || target >= next.length) return next;
  const tmp = next[index]!;
  next[index] = next[target]!;
  next[target] = tmp;
  return next;
}
