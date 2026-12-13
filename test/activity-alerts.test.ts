import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALERT_SCAN_PERIOD_MINUTES, alertAlarmName } from '../src/background/alerts';
import {
  ACTIVITY_BURST, ACTIVITY_MAX_PAGES, activityEventLine, applyHistoryRead, collectActivityCandidates, describeActivity, hasTransferMemo, mergeActivityFeed, minimumRaw, needOlderHistory,
  normalizeActivityMemory, oldestOpInstance, packActivityNotes, pruneActivityMemory, rawMeetsMinimum, type ActivityCandidates, type ActivityNote, type ChainActivityOp,
} from '../src/lib/activity-alerts';
import { TRANSFER_MIN_SAVE_MS, transferMinDraft, transferMinError, transferMinFeedback, transferMinOnCommit, transferMinUnsavedNote } from '../src/lib/settings';

const acct = '1.2.17';
const bob = '1.2.9';
const secret = 'super-secret-memo-plaintext';
const bts = (amount: string | number) => ({ amount: String(amount), asset_id: '1.3.0' });
const cny = (amount: string | number) => ({ amount: String(amount), asset_id: '1.3.113' });
const assets = {
  '1.3.0': { symbol: 'BTS', precision: 5 },
  '1.3.113': { symbol: 'CNY', precision: 4 },
};

function op(id: number, type: number, data: Record<string, unknown>): ChainActivityOp {
  return { id: `1.11.${id}`, op: [type, data] };
}
function transfer(id: number, amount: ReturnType<typeof bts> = bts(100000), extra: Record<string, unknown> = {}, from = bob): ChainActivityOp {
  return op(id, 0, { from, to: acct, amount, ...extra });
}
function fill(id: number, orderId: string, pays = bts(100000), receives = cny(25000)): ChainActivityOp {
  return op(id, 4, { account_id: acct, order_id: orderId, pays, receives, is_maker: true });
}

const flags = { accountId: acct, transferAlerts: true, orderFillAlerts: true };

function present(c: ActivityCandidates, over: Record<string, unknown> = {}) {
  return describeActivity({
    network: 'mainnet',
    accountId: acct,
    accountName: 'alice',
    en: false,
    transferAlertMin: '',
    candidates: c,
    assets,
    accountNames: { [bob]: 'bob' },
    orderOpen: {},
    ...over,
  });
}

describe('activity high-water mark', () => {
  it('records the newest op on the first read and does not notify', () => {
    const first = collectActivityCandidates({
      ops: [transfer(40), transfer(30), fill(20, '1.7.1')],
      head: null,
      ...flags,
    });
    expect(first.baselined).toBe(true);
    expect(first.nextHead).toBe(40);
    expect(first.transfers).toEqual([]);
    expect(first.fills).toEqual([]);
    expect(collectActivityCandidates({ ops: [], head: null, ...flags })).toMatchObject({ baselined: false, nextHead: null });
  });

  it('notifies only operations above the mark, including after an account was already baselined', () => {
    const again = collectActivityCandidates({
      ops: [transfer(50), transfer(40), fill(20, '1.7.1')],
      head: 40,
      ...flags,
    });
    expect(again.baselined).toBe(false);
    expect(again.nextHead).toBe(50);
    expect(again.transfers.map((t) => t.opId)).toEqual(['1.11.50']);
    expect(again.fills).toEqual([]);
  });

  it('still advances the mark when the alert toggles are off', () => {
    const quiet = collectActivityCandidates({
      ops: [transfer(8), fill(9, '1.7.2')],
      head: 3,
      accountId: acct,
      transferAlerts: false,
      orderFillAlerts: false,
    });
    expect(quiet.nextHead).toBe(9);
    expect(quiet.transfers).toEqual([]);
    expect(quiet.fills).toEqual([]);
  });

  it('keeps per-network heads and drops stale ones only after the cap', () => {
    const memory = normalizeActivityMemory({
      head: { 'mainnet:1.2.17': 10, 'testnet:1.2.17': 4, 'nope': 1, 'mainnet:1.2.3': -1, 'mainnet:bob': 2 },
    });
    expect(memory.head).toEqual({ 'mainnet:1.2.17': 10, 'testnet:1.2.17': 4 });
    const bloated = { head: { ...memory.head } };
    for (let i = 0; i < 210; i++) bloated.head[`mainnet:1.2.${1000 + i}`] = i;
    const pruned = pruneActivityMemory(bloated, ['mainnet:1.2.17', 'testnet:1.2.17']);
    expect(pruned.head['mainnet:1.2.17']).toBe(10);
    expect(pruned.head['testnet:1.2.17']).toBe(4);
    expect(Object.keys(pruned.head).length).toBeLessThanOrEqual(200);
  });

  it('pages further only while the page is entirely newer than the mark', () => {
    expect(oldestOpInstance(['1.11.50', '1.11.40'])).toBe(40);
    expect(needOlderHistory(40, 10, 40)).toBe(true);
    expect(needOlderHistory(10, 10, 10)).toBe(false);
    expect(needOlderHistory(40, null, 40)).toBe(false);
    expect(needOlderHistory(40, 10, null)).toBe(false);
  });
});

function noteSafe(instance: number, accountId: string, hasMemo: boolean): ActivityNote {
  return {
    id: `alert:in:${accountId}:${instance}`,
    title: hasMemo ? '收款到账 · 有备注' : '收款到账',
    message: String(instance),
    newestOpId: `1.11.${instance}`,
    instance,
    kind: 'transfer',
    network: 'mainnet',
    accountId,
    accountName: accountId,
    count: 1,
    hasMemo,
    en: false,
  };
}

describe('one-minute alert alarm', () => {
  it('scans every minute and replaces a previous 5-minute alarm on worker start', () => {
    expect(ALERT_SCAN_PERIOD_MINUTES).toBe(1);
    expect(alertAlarmName()).toBe('bts-alerts');
    const bg = readFileSync(join(__dirname, '../src/background/index.ts'), 'utf8');
    const createLine = 'void chrome.alarms.create(alertAlarmName(), { periodInMinutes: ALERT_SCAN_PERIOD_MINUTES });';
    const lines = bg.split('\n');
    const at = lines.findIndex((line) => line === createLine);
    expect(at).toBeGreaterThan(0);
    // Module scope: a worker start runs this unconditionally, not only when the alarm is missing.
    expect(lines.slice(Math.max(0, at - 12), at).join('\n')).not.toMatch(/alarms\.get\(|if\s*\(/);
    expect(bg).not.toContain('periodInMinutes: 5');
    // Same name replaces. An install that still has the old 5-minute period ends on 1 minute.
    const table = new Map<string, { periodInMinutes: number }>();
    const create = (name: string, info: { periodInMinutes: number }) => { table.set(name, info); };
    create(alertAlarmName(), { periodInMinutes: 5 });
    create(alertAlarmName(), { periodInMinutes: ALERT_SCAN_PERIOD_MINUTES });
    expect([...table.entries()]).toEqual([['bts-alerts', { periodInMinutes: 1 }]]);
    const alerts = readFileSync(join(__dirname, '../src/background/alerts.ts'), 'utf8');
    expect(alerts).toContain('export const ALERT_SCAN_PERIOD_MINUTES = 1');
    expect(alerts).toContain('if (!scanning)');
    expect(ACTIVITY_MAX_PAGES).toBe(4);
    expect(ACTIVITY_BURST).toBe(3);
    expect(needOlderHistory(40, 40, 30)).toBe(false);
    expect(needOlderHistory(50, 40, 30)).toBe(true);
  });
});

describe('incoming transfer alerts', () => {
  it('shows amount, symbol, precision, and sender, and only flags a memo', () => {
    const row = transfer(12, bts(150000), { memo: { from: 'BTSaaa', to: 'BTSbbb', nonce: '1', message: secret } });
    expect(hasTransferMemo(row.op[1])).toBe(true);
    const collected = collectActivityCandidates({ ops: [row, transfer(11, bts(0)), op(10, 0, { from: acct, to: acct, amount: bts(100000) }), op(9, 0, { from: acct, to: bob, amount: bts(100000) })], head: 1, ...flags });
    expect(collected.transfers).toHaveLength(1);
    expect(collected.transfers[0]).toMatchObject({ hasMemo: true, from: bob, assetId: '1.3.0' });
    expect(Object.keys(collected.transfers[0]!)).not.toContain('memo');
    const zh = present(collected);
    expect(zh.complete).toBe(true);
    expect(zh.notes).toHaveLength(1);
    expect(zh.notes[0]!.title).toBe('收款到账 · 有备注');
    expect(zh.notes[0]!.message).toBe('alice 收到 1.5 BTS，来自 bob');
    expect(zh.notes[0]!.message.endsWith('有备注')).toBe(false);
    expect(zh.notes[0]!.id).toBe('alert:in:mainnet:1.2.17:1.11.12');
    expect(JSON.stringify(zh.notes)).not.toContain(secret);
    expect(zh.events[0]!.hasMemo).toBe(true);
    expect(activityEventLine(zh.events[0]!, false)).toBe('有备注 · 收到 1.5 BTS，来自 bob');
    expect(activityEventLine(zh.events[0]!, true)).toBe('Has a memo · Received 1.5 BTS from bob');
    expect(activityEventLine(zh.events[0]!, false)).not.toContain('有备注。');
    const en = present(collected, { en: true });
    expect(en.notes[0]!.title).toBe('Transfer received · Has a memo');
    expect(en.notes[0]!.message).toBe('alice received 1.5 BTS from bob');
    expect(en.notes[0]!.title + en.notes[0]!.message).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('collapses a burst into one summary and applies the minimum in that asset unit', () => {
    const ops = [2, 3, 4, 5, 6].map((id) => transfer(id, bts(100000)));
    const burst = collectActivityCandidates({ ops, head: 1, ...flags });
    const zh = present(burst);
    expect(zh.notes).toHaveLength(1);
    expect(zh.notes[0]!.message).toContain('收到 5 笔转账');
    expect(zh.notes[0]!.id.startsWith('alert:in-sum:mainnet:1.2.17:')).toBe(true);
    expect(zh.notes[0]!.title).toBe('收款到账');
    const memo = { from: 'BTSaaa', to: 'BTSbbb', nonce: '1', message: 'hidden' };
    const mixed = present(collectActivityCandidates({
      ops: [transfer(9, bts(100000), { memo }), transfer(8, bts(100000)), transfer(7, bts(100000), { memo })],
      head: 1, ...flags,
    }));
    expect(mixed.notes).toHaveLength(1);
    expect(mixed.notes[0]!.title).toBe('收款到账');
    const allMemo = present(collectActivityCandidates({
      ops: [9, 8, 7].map((id) => transfer(id, bts(100000), { memo })),
      head: 1, ...flags,
    }));
    expect(allMemo.notes[0]!.title).toBe('收款到账 · 有备注');
    const cross = packActivityNotes([
      noteSafe(12, '1.2.3', true),
      noteSafe(11, '1.2.4', false),
    ], 1);
    expect(cross[0]!.title).not.toContain('有备注');
    const crossAll = packActivityNotes([
      noteSafe(12, '1.2.3', true),
      noteSafe(11, '1.2.4', true),
    ], 1);
    expect(crossAll[0]!.title).toContain('有备注');
    const en = present(burst, { en: true });
    expect(en.notes[0]!.message).toBe('alice received 5 transfers');
    expect(en.notes[0]!.message).not.toMatch(/[\u4e00-\u9fff]/);
    expect(ACTIVITY_BURST).toBe(3);

    const two = collectActivityCandidates({ ops: [transfer(3, cny(25000)), transfer(2, bts(100000))], head: 1, ...flags });
    expect(present(two).notes).toHaveLength(2);
    expect(present(two).notes[0]!.message).toContain('1 BTS');
    expect(present(two).notes[1]!.message).toContain('2.5 CNY');

    const filtered = present(collectActivityCandidates({
      ops: [transfer(4, bts(200000)), transfer(3, bts(99999)), transfer(2, cny(5000))],
      head: 1,
      ...flags,
    }), { transferAlertMin: '1' });
    expect(filtered.notes.map((n) => n.message)).toEqual(['alice 收到 2 BTS，来自 bob']);
    expect(minimumRaw('1', 5)).toBe(100000n);
    expect(minimumRaw('0.000001', 5)).toBe(1n);
    expect(minimumRaw('1.2', 0)).toBe(2n);
    expect(rawMeetsMinimum(99999n, 5, '1')).toBe(false);
    expect(rawMeetsMinimum(100000n, 5, '1')).toBe(true);
    expect(rawMeetsMinimum(1n, 5, '')).toBe(true);
  });

  it('holds the mark when an asset was not looked up', () => {
    const collected = collectActivityCandidates({ ops: [transfer(4)], head: 1, ...flags });
    const held = present(collected, { assets: {} });
    expect(held.complete).toBe(false);
    expect(held.notes).toEqual([]);
    const skipped = present(collected, { assets: { '1.3.0': null } });
    expect(skipped.complete).toBe(true);
    expect(skipped.notes).toEqual([]);
  });
});

describe('limit order fill alerts', () => {
  it('reports partial and full fills with the market and both amounts', () => {
    const openAndCancel = [
      op(13, 2, { order: '1.7.3', fee_paying_account: acct }),
      fill(12, '1.7.3', bts(100000), cny(25000)),
      fill(11, '1.7.4', bts(100000), cny(25000)),
      op(10, 4, { account_id: bob, order_id: '1.7.5', pays: bts(1), receives: cny(1) }),
    ];
    const collected = collectActivityCandidates({ ops: openAndCancel, head: 1, ...flags });
    expect(collected.fills.map((f) => f.orderId)).toEqual(['1.7.4', '1.7.3']);
    const zh = present(collected, { orderOpen: { '1.7.3': false, '1.7.4': true } });
    expect(zh.complete).toBe(true);
    expect(zh.notes[0]!.message).toContain('部分成交');
    expect(zh.notes[0]!.message).toContain('BTS/CNY');
    expect(zh.notes[0]!.message).toContain('支付 1 BTS');
    expect(zh.notes[0]!.message).toContain('收到 2.5 CNY');
    expect(zh.notes[0]!.id.endsWith(':part')).toBe(true);
    expect(zh.notes[1]!.message).toContain('部分成交');
    const both = [
      fill(15, '1.7.8', bts(50000), cny(12500)),
      fill(14, '1.7.8', bts(50000), cny(12500)),
    ];
    const closed = present(collectActivityCandidates({ ops: both, head: 1, ...flags }), { orderOpen: { '1.7.8': false } });
    expect(closed.notes[0]!.message).toContain('部分成交');
    expect(closed.notes[1]!.message).toContain('全部成交');
    expect(closed.notes[1]!.id.endsWith(':full')).toBe(true);
    const en = present(collected, { en: true, orderOpen: { '1.7.3': false, '1.7.4': true } });
    expect(en.notes.map((n) => n.message).join('\n')).not.toMatch(/[\u4e00-\u9fff]/);
    expect(en.notes[0]!.message).toContain('BTS/CNY paid 1 BTS, received 2.5 CNY, partially filled');
  });

  it('summarizes a burst of fills and waits when an order was not looked up', () => {
    const ops = [2, 3, 4].map((id) => fill(id, `1.7.${id}`));
    const collected = collectActivityCandidates({ ops, head: 1, ...flags });
    const zh = present(collected, { orderOpen: { '1.7.2': false, '1.7.3': true, '1.7.4': false } });
    expect(zh.notes).toHaveLength(1);
    expect(zh.notes[0]!.message).toContain('3 笔挂单成交');
    expect(zh.notes[0]!.id).toBe('alert:fill-sum:mainnet:1.2.17:1.11.4');
    const later = present(collectActivityCandidates({ ops: [2, 3, 4, 9].map((id) => fill(id, `1.7.${id}`)), head: 1, ...flags }), { orderOpen: { '1.7.2': false, '1.7.3': false, '1.7.4': false, '1.7.9': true } });
    expect(later.notes[0]!.id).toBe('alert:fill-sum:mainnet:1.2.17:1.11.9');
    expect(later.notes[0]!.id).not.toBe(zh.notes[0]!.id);
    const en = present(collected, { en: true, orderOpen: { '1.7.2': false, '1.7.3': true, '1.7.4': false } });
    expect(en.notes[0]!.message).toBe('alice: 3 limit orders filled');
    expect(en.notes[0]!.message).not.toMatch(/[\u4e00-\u9fff]/);
    expect(present(collected, { orderOpen: { '1.7.2': false } }).complete).toBe(false);
  });
});

describe('notification packing and empty history', () => {
  function note(partial: Partial<ActivityNote> & Pick<ActivityNote, 'instance' | 'kind' | 'accountId'>): ActivityNote {
    return {
      id: `alert:${partial.kind}:${partial.accountId}:${partial.instance}`,
      title: partial.kind === 'transfer' ? '收款到账' : '挂单成交',
      message: String(partial.instance),
      newestOpId: `1.11.${partial.instance}`,
      network: 'mainnet',
      accountName: partial.accountId,
      count: 1,
      hasMemo: false,
      en: false,
      ...partial,
    };
  }

  it('merges by account and type so both kinds stay within four notices, ordered by time', () => {
    const transfers = [10, 30, 50, 70, 90, 110].map((instance, i) => note({ instance, kind: 'transfer', accountId: `1.2.${i + 1}` }));
    const fills = [20, 40].map((instance, i) => note({ instance, kind: 'fill', accountId: `1.2.${i + 8}` }));
    const packed = packActivityNotes([...fills, ...transfers].reverse());
    expect(packed.length).toBeLessThanOrEqual(4);
    expect(packed.some((n) => n.kind === 'transfer')).toBe(true);
    expect(packed.some((n) => n.kind === 'fill')).toBe(true);
    expect(packed.reduce((sum, n) => sum + n.count, 0)).toBe(8);
    expect(packed.map((n) => n.instance)).toEqual([...packed].sort((a, b) => a.instance - b.instance).map((n) => n.instance));
    expect(packed.map((n) => n.accountId).join()).not.toBe(transfers.map((n) => n.accountId).join());
  });

  it('does not store a watermark for one empty page, and does store 0 after a second successful empty', () => {
    const first = applyHistoryRead(undefined, false, 'empty', null);
    expect(first.head).toBeUndefined();
    expect(first.emptyOnce).toBe(true);
    expect(first.baselined).toBe(false);
    const failed = applyHistoryRead(undefined, true, 'failed', null);
    expect(failed.head).toBeUndefined();
    expect(failed.emptyOnce).toBe(true);
    const confirmed = applyHistoryRead(undefined, true, 'empty', null);
    expect(confirmed).toMatchObject({ head: 0, emptyOnce: false, baselined: true });
    const flooded = applyHistoryRead(undefined, false, 'data', 400);
    expect(flooded).toMatchObject({ head: 400, baselined: true });
    const after = applyHistoryRead(0, false, 'data', 3);
    expect(after).toMatchObject({ head: 3, baselined: false });
  });

  it('keeps feed events that a summary notification would otherwise hide', () => {
    const row = transfer(4, bts(100000));
    const described = present(collectActivityCandidates({ ops: [row], head: 1, ...flags }));
    expect(described.events).toHaveLength(1);
    const merged = mergeActivityFeed([], described.events);
    expect(activityEventLine(merged[0]!, false)).toContain('1 BTS');
    expect(normalizeActivityMemory({ feed: described.events }).feed).toHaveLength(1);
  });
});

describe('minimum amount field', () => {
  it('rejects letters, signs, and exponents and accepts a plain decimal', () => {
    expect(transferMinError('abc')).toBe(true);
    expect(transferMinError('-1')).toBe(true);
    expect(transferMinError('1e3')).toBe(true);
    expect(transferMinError('1.2.3')).toBe(true);
    expect(transferMinError('')).toBe(false);
    expect(transferMinError('0')).toBe(false);
    expect(transferMinError('0.01')).toBe(false);
    expect(transferMinError('1')).toBe(false);
    expect(transferMinOnCommit('1e3')).toEqual({ value: null, error: true });
    expect(transferMinOnCommit('51e3')).toEqual({ value: null, error: true });
    expect(transferMinOnCommit('')).toEqual({ value: '', error: false });
    expect(transferMinOnCommit('0')).toEqual({ value: '', error: false });
    expect(transferMinOnCommit('1.25')).toEqual({ value: '1.25', error: false });
    expect(transferMinDraft('1')).toBe('valid');
    expect(transferMinDraft('1e')).toBe('invalid');
    expect(transferMinDraft('1e3')).toBe('invalid');
    expect(transferMinDraft('10.')).toBe('incomplete');
    expect(transferMinOnCommit('10.')).toEqual({ value: null, error: false });
    expect(transferMinUnsavedNote('5', false)).toBe('未保存，仍使用 5');
    expect(transferMinUnsavedNote('5', true)).toBe('Not saved; still using 5');
    expect(transferMinUnsavedNote('', false)).toBe('未保存，仍为不限');
    expect(transferMinUnsavedNote('', true)).toBe('Not saved; still unlimited');
    expect(transferMinFeedback('invalid', '5', false, true)).toBe('请输入 0 或正数，例如 1 或 0.01。未保存，仍使用 5。');
    expect(transferMinFeedback('invalid', '5', true, true)).toBe('Enter 0 or a positive number, such as 1 or 0.01. Not saved; still using 5');
    expect(transferMinFeedback('invalid', '', false, true)).toBe('请输入 0 或正数，例如 1 或 0.01。未保存，仍为不限。');
    expect(transferMinFeedback('incomplete', '5', false, true)).toBe('未保存，仍使用 5');
    expect(transferMinFeedback('incomplete', '5', true, true)).toBe('Not saved; still using 5');
    expect(transferMinFeedback('incomplete', '', true, true)).not.toMatch(/[\u4e00-\u9fff]/);
    expect(TRANSFER_MIN_SAVE_MS).toBe(600);
    const ui = readFileSync(join(__dirname, '../src/ui/settings.tsx'), 'utf8');
    const field = ui.slice(ui.indexOf('function TransferMinField'), ui.indexOf('function Row'));
    expect(field).toContain('data-testid="pref-transfer-min-error"');
    expect(field).toContain('data-testid="pref-transfer-min-kept"');
    expect(field).toContain("transferMinFeedback('invalid', value, lang === 'en', showKept)");
    expect(field).toContain('className="small muted" data-testid="pref-transfer-min-kept"');
    expect(field).toContain('onBlur={commitNow}');
    expect(field).toContain("e.key === 'Enter'");
    expect(field).toContain('TRANSFER_MIN_SAVE_MS');
    expect(field).toContain("addEventListener('pagehide'");
    expect(field).toContain("addEventListener('visibilitychange'");
    expect(field).toContain('saveIfReady()');
    expect(field).not.toMatch(/onChange=\{[\s\S]*?onCommit/);
    const css = readFileSync(join(__dirname, '../static/styles.css'), 'utf8');
    expect(css).toContain('.setting-row-stack');
    expect(css).toContain('.pref-min-input');
    expect(css).toContain('order-focus-fade');
    expect(css).toMatch(/\.assets, \.activity, \.home-activity \{ padding: 0 8px;/);
    const history = readFileSync(join(__dirname, '../src/ui/history.tsx'), 'utf8');
    expect(history).toContain('if (!focusId) setDetail(null)');
    expect(history).toContain("hash === '#/history'");
    const orders = readFileSync(join(__dirname, '../src/ui/orders.tsx'), 'utf8');
    expect(orders).toContain('order-focus');
    expect(orders).toContain('setTimeout(() => setLitOrder(undefined), 4000)');
    const alerts = readFileSync(join(__dirname, '../src/background/alerts.ts'), 'utf8');
    expect(alerts).toContain('applyHistoryRead');
    expect(alerts).toContain("read: 'failed'");
    expect(alerts).toContain('fetchNodeHistory');
    expect(alerts).toContain('packActivityNotes');
  });
});
