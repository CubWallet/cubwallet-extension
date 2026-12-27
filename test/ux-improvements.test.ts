import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { acceptAccountLookup, isAccountIdQuery, normalizeAccountQuery } from '../src/lib/account-lookup';
import { approvalQueueLabel, approvalQueueMeta, badgeForPendingApprovals } from '../src/lib/approval-queue';
import { isSmallHomeAsset, sortHomeTokenRows, splitSmallHomeAssets } from '../src/lib/home-assets';
import { backupPhraseWordHint } from '../src/lib/import-phrase';
import { nodeHealth } from '../src/lib/node-status';
import { parsePasswordCooldownSeconds, passwordCooldownLabel } from '../src/lib/password-cooldown';
import {
  clearSendDraft, isSendDraftEmpty, parseSendDraft, readSendDraft, sendDraftKey, writeSendDraft,
} from '../src/lib/send-draft';
import type { BalanceView } from '../src/lib/messages';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

const bal = (asset_id: string, symbol: string, amount: string, precision = 5): BalanceView => ({
  asset_id, symbol, amount, precision,
});

describe('recipient lookup by name or id', () => {
  it('detects account ids and keeps id queries intact', () => {
    expect(isAccountIdQuery('1.2.9')).toBe(true);
    expect(isAccountIdQuery(' 1.2.100 ')).toBe(true);
    expect(isAccountIdQuery('alice')).toBe(false);
    expect(normalizeAccountQuery(' Alice ')).toBe('alice');
    expect(normalizeAccountQuery('1.2.9')).toBe('1.2.9');
  });

  it('accepts a resolved row when the user typed the account id', () => {
    expect(acceptAccountLookup('1.2.9', '1.2.9', 1, 1, { name: 'bob', id: '1.2.9' })).toEqual({ name: 'bob', id: '1.2.9' });
    expect(acceptAccountLookup('1.2.9', '1.2.9', 1, 1, { name: 'bob', id: '1.2.8' })).toBe('missing');
    expect(acceptAccountLookup('1.2.9', '1.2.9', 1, 1, null)).toBe('missing');
  });

  it('send page distinguishes lookup failure from a missing account and can retry', () => {
    const src = read('src/ui/send.tsx');
    expect(src).toContain("setResolved('error')");
    expect(src).toContain('暂时无法校验收款账户，请检查节点');
    expect(src).toContain('send-to-retry');
    expect(src).toContain('输入账户名或编号');
    const bg = read('src/background/index.ts');
    expect(bg).toContain('loadRecipientAccount');
    expect(bg).toContain('getObjects([q])');
  });
});

describe('home asset sort and dust fold', () => {
  const prices = {
    '1.3.0': { bts: 1, CNY: 0.2, USD: 0.03 },
    '1.3.1': { bts: 10, CNY: 2, USD: 0.3 },
    '1.3.2': { bts: 0.01, CNY: 0.002, USD: 0.0003 },
    '1.3.3': { bts: null, CNY: null, USD: null },
  };

  it('keeps BTS first and sorts the rest by fiat value, then symbol', () => {
    const rows = [
      bal('1.3.3', 'ZZZ', '100000'),
      bal('1.3.2', 'DUST', '100000'),
      bal('1.3.0', 'BTS', '1'),
      bal('1.3.1', 'CNY', '50000', 4),
    ];
    expect(sortHomeTokenRows(rows, prices).map((r) => r.symbol)).toEqual(['BTS', 'CNY', 'DUST', 'ZZZ']);
  });

  it('folds non-zero dust under 1 CNY and never folds BTS or zero balances', () => {
    expect(isSmallHomeAsset(bal('1.3.2', 'DUST', '100000'), prices)).toBe(true); // 1 * 0.002 = 0.002 CNY
    expect(isSmallHomeAsset(bal('1.3.1', 'CNY', '50000', 4), prices)).toBe(false); // 5 * 2 = 10 CNY
    expect(isSmallHomeAsset(bal('1.3.0', 'BTS', '1'), prices)).toBe(false);
    expect(isSmallHomeAsset(bal('1.3.2', 'DUST', '0'), prices)).toBe(false);
    const split = splitSmallHomeAssets([
      bal('1.3.0', 'BTS', '100000'),
      bal('1.3.1', 'CNY', '50000', 4),
      bal('1.3.2', 'DUST', '100000'),
    ], prices);
    expect(split.main.map((r) => r.symbol)).toEqual(['BTS', 'CNY']);
    expect(split.small.map((r) => r.symbol)).toEqual(['DUST']);
  });
});

describe('import phrase word hint', () => {
  it('hints only when the input looks like words and the count is not 12', () => {
    expect(backupPhraseWordHint('secretpassword')).toBeNull();
    expect(backupPhraseWordHint('one two three')).toBe(3);
    expect(backupPhraseWordHint('a b c d e f g h i j k l')).toBeNull();
    expect(backupPhraseWordHint('  one   two  ')).toBe(2);
  });
});

describe('password cooldown parsing', () => {
  it('reads remaining seconds from zh and en limiter messages', () => {
    expect(parsePasswordCooldownSeconds('密码尝试过于频繁,请 15 秒后再试')).toBe(15);
    expect(parsePasswordCooldownSeconds('Too many password attempts; try again in 5 seconds')).toBe(5);
    expect(parsePasswordCooldownSeconds('密码错误')).toBeNull();
    expect(passwordCooldownLabel(4, 'zh')).toBe('密码尝试过于频繁,请 4 秒后再试');
    expect(passwordCooldownLabel(4, 'en')).toMatch(/4 seconds/);
  });
});

describe('send draft storage', () => {
  const memory: Record<string, unknown> = {};
  const session = {
    async get(key: string) { return { [key]: memory[key] }; },
    async set(items: Record<string, unknown>) { Object.assign(memory, items); },
    async remove(key: string) { delete memory[key]; },
  };

  afterEach(() => {
    for (const k of Object.keys(memory)) delete memory[k];
    // @ts-expect-error test shim
    delete globalThis.chrome;
  });

  it('keeps only public form fields and ignores secrets', () => {
    expect(parseSendDraft({ to: 'bob', assetId: '1.3.0', amount: '1', memo: 'hi', password: 'nope', wif: '5K' })).toEqual({
      to: 'bob', assetId: '1.3.0', amount: '1', memo: 'hi',
    });
    expect(parseSendDraft({ password: 'x' })).toBeNull();
    expect(isSendDraftEmpty({ to: '', assetId: '1.3.0', amount: '', memo: '' })).toBe(true);
  });

  it('reads, writes and clears a draft in chrome.storage.session', async () => {
    (globalThis as { chrome?: unknown }).chrome = { storage: { session } };
    await writeSendDraft('1.2.5', { to: 'bob', assetId: '1.3.0', amount: '2', memo: '' });
    expect(memory[sendDraftKey('1.2.5')]).toEqual({ to: 'bob', assetId: '1.3.0', amount: '2', memo: '' });
    expect(await readSendDraft('1.2.5')).toEqual({ to: 'bob', assetId: '1.3.0', amount: '2', memo: '' });
    await clearSendDraft('1.2.5');
    expect(await readSendDraft('1.2.5')).toBeNull();
  });

  it('does not throw when session storage is missing', async () => {
    await expect(readSendDraft('1.2.5')).resolves.toBeNull();
    await expect(writeSendDraft('1.2.5', { to: 'a', assetId: '', amount: '', memo: '' })).resolves.toBeUndefined();
    await expect(clearSendDraft('1.2.5')).resolves.toBeUndefined();
  });
});

describe('approval queue and node health', () => {
  it('numbers the current request and only badges when more than one is waiting', () => {
    expect(approvalQueueMeta(['a', 'b', 'c'], 'b')).toEqual({ pendingCount: 3, pendingIndex: 2 });
    expect(approvalQueueLabel({ pendingCount: 1, pendingIndex: 1 }, 'zh')).toBeNull();
    expect(approvalQueueLabel({ pendingCount: 3, pendingIndex: 1 }, 'zh')).toBe('待处理 1/3');
    expect(approvalQueueLabel({ pendingCount: 3, pendingIndex: 1 }, 'en')).toBe('Pending 1/3');
    expect(badgeForPendingApprovals(1, { text: '2', color: '#c0392b' })).toEqual({ text: '2', color: '#c0392b' });
    expect(badgeForPendingApprovals(3, { text: '2', color: '#c0392b' })).toEqual({ text: '3', color: '#2471a3' });
  });

  it('maps connection and latency onto the header status dot', () => {
    expect(nodeHealth(false, null)).toBe('down');
    expect(nodeHealth(true, { ok: true, latencyMs: 120 })).toBe('ok');
    expect(nodeHealth(true, { ok: true, latencyMs: 400 })).toBe('slow');
    expect(nodeHealth(true, { ok: false })).toBe('down');
  });
});

describe('ui wiring for the eleven improvements', () => {
  it('tracks send inclusion, shows the fee, and restores drafts', () => {
    const src = read('src/ui/send.tsx');
    expect(src).toContain('useTxRecord');
    expect(src).toContain("confirmedLabel={t('已上链', 'Confirmed')}");
    expect(src).toContain("failedLabel={t('失败', 'Failed')}");
    expect(src).toContain('预估手续费');
    expect(src).toContain('收款账户就是当前账户');
    expect(src).toContain('已恢复未完成的转账');
    expect(src).toContain('clearSendDraft');
  });

  it('adds home node health, silent refresh and stale retry', () => {
    const src = read('src/ui/home.tsx');
    expect(src).toContain('node-health');
    expect(src).toContain('12_000');
    expect(src).toContain('数据可能已过期 · 重试');
    expect(src).toContain('显示小额资产');
    expect(src).toContain('visibilitychange');
  });

  it('covers import visibility, copy feedback, unlock cooldown and approval queue', () => {
    expect(read('src/ui/import-account.tsx')).toContain('imp-word-hint');
    expect(read('src/ui/import-account.tsx')).toContain('PasswordField');
    expect(read('src/ui/accounts.tsx')).toContain('已复制 ✓');
    expect(read('src/ui/accounts.tsx')).toContain('复制失败');
    expect(read('src/ui/popup.tsx')).toContain('usePasswordCooldown');
    expect(read('src/ui/approval.tsx')).toContain('approval-queue');
    expect(read('src/ui/approval.tsx')).toContain('UnlockInline');
    expect(read('src/background/index.ts')).toContain('focusNextApproval');
    expect(read('src/background/index.ts')).toContain('pendingCount');
  });
});
