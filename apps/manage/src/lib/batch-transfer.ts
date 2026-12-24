/**
 * Batch transfer / airdrop parsing and validation.
 * Transfers omit memo unless a plaintext note is supplied; this page never encrypts memos.
 */
import { parseAmount } from '../../../../src/lib/amount';
import { FEE } from './wallet';

export interface BatchRowInput {
  account: string;
  amount: string;
  memo?: string;
}

export interface ResolvedBatchRow extends BatchRowInput {
  index: number;
  accountId: string | null;
  accountName: string;
  amountRaw: bigint | null;
  error: string | null;
  duplicate: boolean;
}

const ACCOUNT_HEADERS = /^(account|账户|收款账户|收款人|to)$/i;
const AMOUNT_HEADERS = /^(amount|数量|金额|qty|quantity)$/i;

export function isBatchHeader(account: string, amount: string): boolean {
  return ACCOUNT_HEADERS.test(account.trim()) && AMOUNT_HEADERS.test(amount.trim());
}

export function memoRowsHint(rows: BatchRowInput[]): string | null {
  const hits = rows
    .map((row, i) => (row.memo?.trim() ? i + 1 : 0))
    .filter((n) => n > 0);
  if (!hits.length) return null;
  return `当前批量转账暂不支持链上加密备注。第 ${hits.join('、')} 行的备注已被忽略，不会上链。`;
}

export function parseBatchText(text: string): BatchRowInput[] {
  const rows: BatchRowInput[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const parts = trimmed.split(/[,，\t ]+/).map((p) => p.trim()).filter(Boolean);
    if (parts.length < 2) throw new Error(`无法解析这一行：${trimmed}`);
    if (isBatchHeader(parts[0]!, parts[1]!)) continue;
    rows.push({ account: parts[0]!, amount: parts[1]!, memo: parts.slice(2).join(' ') || undefined });
  }
  return rows;
}

export function parseBatchCsv(text: string): BatchRowInput[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return [];
  const rows: BatchRowInput[] = [];
  for (let i = 0; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]!);
    if (i === 0 && isBatchHeader(cols[0] ?? '', cols[1] ?? '')) continue;
    if (cols.length < 2) throw new Error(`CSV 第 ${i + 1} 行列数不足`);
    rows.push({ account: cols[0]!.trim(), amount: cols[1]!.trim(), memo: cols[2]?.trim() || undefined });
  }
  return rows;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',' || ch === '\t') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

export function validateBatchRows(
  rows: BatchRowInput[],
  resolved: Record<string, { id: string; name: string } | null>,
  precision: number,
  available: bigint,
  fee?: { assetId?: string; feeRaw?: bigint; btsAvailable?: bigint },
): { rows: ResolvedBatchRow[]; total: bigint; count: number; problems: string[] } {
  const seen = new Map<string, number>();
  const out: ResolvedBatchRow[] = [];
  let total = 0n;
  const problems: string[] = [];
  rows.forEach((row, index) => {
    const key = row.account.trim();
    const hit = resolved[key] ?? resolved[key.toLowerCase()] ?? null;
    let amountRaw: bigint | null = null;
    let error: string | null = null;
    try {
      amountRaw = parseAmount(row.amount, precision);
      if (amountRaw <= 0n) error = '数量必须大于 0';
    } catch (e) {
      error = (e as Error).message;
    }
    if (!key) error = error ?? '账户不能为空';
    else if (!hit) error = error ?? '无效账户';
    const id = hit?.id ?? null;
    if (id) seen.set(id, (seen.get(id) ?? 0) + 1);
    if (amountRaw && amountRaw > 0n && !error) total += amountRaw;
    out.push({
      ...row,
      index,
      accountId: id,
      accountName: hit?.name ?? key,
      amountRaw,
      error,
      duplicate: false,
    });
  });
  for (const row of out) {
    if (row.accountId && (seen.get(row.accountId) ?? 0) > 1) {
      row.duplicate = true;
    }
  }
  if (out.some((r) => r.error)) problems.push('存在无效账户或金额');
  if (out.some((r) => r.duplicate)) problems.push('存在重复收款账户');
  if (total > available) problems.push('总发送金额超过可用余额');
  const feeRaw = fee?.feeRaw ?? 0n;
  if (fee?.assetId === '1.3.0' && feeRaw > 0n && total + feeRaw > available) {
    problems.push('转出 BTS 总额加上预估手续费超过可用余额');
  } else if (fee?.assetId && fee.assetId !== '1.3.0' && feeRaw > 0n && fee.btsAvailable != null && feeRaw > fee.btsAvailable) {
    problems.push('预估手续费超过可用 BTS 余额');
  }
  if (!out.length) problems.push('没有可发送的记录');
  return { rows: out, total, count: out.length, problems };
}

export function buildBatchTransfers(input: {
  from: string;
  assetId: string;
  rows: Array<{ accountId: string; amountRaw: bigint }>;
}): Array<[string, Record<string, unknown>]> {
  if (!/^1\.2\.\d+$/.test(input.from)) throw new Error('付款账户无效');
  if (!/^1\.3\.\d+$/.test(input.assetId)) throw new Error('资产 ID 无效');
  if (!input.rows.length) throw new Error('没有可发送的记录');
  return input.rows.map((row) => {
    if (!/^1\.2\.\d+$/.test(row.accountId)) throw new Error('收款账户无效');
    if (row.amountRaw <= 0n) throw new Error('数量必须大于 0');
    return ['transfer', {
      fee: FEE,
      from: input.from,
      to: row.accountId,
      amount: { amount: row.amountRaw.toString(), asset_id: input.assetId },
      extensions: [],
    }] as [string, Record<string, unknown>];
  });
}
