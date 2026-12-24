import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  chainTimeToLocalInput, localInputToChainTime, nowLocalInput, plusDaysLocalInput,
} from '../apps/manage/src/lib/local-time';
import { loadSavedPreimages, savePreimage } from '../apps/manage/src/lib/htlc-store';
import { prepareHtlcHash } from '../src/lib/htlc';
import { MANAGE_CURRENCY_KEY, persistCurrency, readStoredCurrency } from '../apps/manage/src/lib/valuation';

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');

describe('manage local time', () => {
  it('round-trips a local datetime through chain UTC without shifting the minute', () => {
    const local = '2026-12-23T20:18';
    const chain = localInputToChainTime(local);
    expect(chain).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
    expect(chainTimeToLocalInput(chain)).toBe(local);
    expect(chainTimeToLocalInput(`${chain}`)).toBe(local);
  });

  it('treats a zone-less chain timestamp as UTC when filling a local picker', () => {
    const chain = '2026-01-01T00:00:00';
    const local = chainTimeToLocalInput(chain);
    expect(localInputToChainTime(local)).toBe(chain);
  });

  it('builds now and 30-day defaults for datetime-local inputs', () => {
    const now = new Date('2026-12-23T12:00:00Z');
    expect(nowLocalInput(now)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(plusDaysLocalInput(30, now)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(plusDaysLocalInput(30, now)).not.toBe(nowLocalInput(now));
  });
});

describe('manage valuation currency', () => {
  it('defaults to USD and remembers CNY in local storage', () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: Storage }).localStorage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => { store.set(k, v); },
      removeItem: (k) => { store.delete(k); },
      clear: () => store.clear(),
      key: () => null,
      length: 0,
    };
    expect(readStoredCurrency()).toBe('USD');
    persistCurrency('CNY');
    expect(store.get(MANAGE_CURRENCY_KEY)).toBe('CNY');
    expect(readStoredCurrency()).toBe('CNY');
    persistCurrency('USD');
    expect(readStoredCurrency()).toBe('USD');
    store.set(MANAGE_CURRENCY_KEY, 'EUR');
    expect(readStoredCurrency()).toBe('USD');
  });
});

describe('manage flow pages', () => {
  it('opens flash, pools, assets and credit on the current account lists', () => {
    const flash = read('../apps/manage/src/pages/Flash.tsx');
    expect(flash).toContain("t('我的资金池', 'My funds')");
    expect(flash).toContain("t('借款并还款（测试）', 'Borrow and repay (test)')");
    expect(flash).toContain("useState<Kind>(initial)");
    expect(flash).toContain("selected.owner !== s.viewed.id");
    const pools = read('../apps/manage/src/pages/Pools.tsx');
    expect(pools).toContain("t('我的仓位', 'My positions')");
    expect(pools).toContain("t('+ 新建仓位', '+ New position')");
    expect(pools).toContain("t('我创建的池子', 'Pools I created')");
    expect(pools).toContain('!mine.some((p) => p.id === poolId)');
    expect(pools).toContain("t('全部流动池', 'All pools')");
    expect(pools).toContain("t('创建原生池', 'Create native pool')");
    expect(pools).toContain("t('添加流动性', 'Add liquidity')");
    expect(pools).toContain('filterPoolsByAssets');
    expect(pools).toContain('pool-filter-a');
    expect(pools).toContain('pool-filter-b');
    expect(pools).toContain('LiveRefreshBar');
    const wizard = read('../apps/manage/src/pages/PoolAddWizard.tsx');
    expect(wizard).toContain("t('V2 · 全区间', 'V2 · Full range')");
    expect(wizard).toContain("t('V3 · 自定义区间', 'V3 · Custom range')");
    expect(wizard).toContain('wizard-continue');
    const session = read('../apps/manage/src/lib/session.tsx');
    expect(session).toContain('LIVE_REFRESH_MS');
    expect(session).toContain('visibilitychange');
    const assets = read('../apps/manage/src/pages/Assets.tsx');
    expect(assets).toContain("t('我发行的资产', 'My issued assets')");
    expect(assets).toContain("t('销毁 / 转入黑洞', 'Burn / black hole')");
    expect(assets).toContain('当前账户不是该资产的发行人');
    expect(assets).not.toContain('whitelist-go');
    expect(assets).toContain("s.go('permissions', { mode: 'whitelist' })");
    const credit = read('../apps/manage/src/pages/Credit.tsx');
    expect(credit).toContain("t('市场借款', 'Market borrow')");
    expect(credit).toContain("t('全部资产', 'All assets')");
    expect(credit).toContain('credit-create-open');
    expect(credit).not.toContain("t('信用借款', 'Credit borrow')");
  });

  it('lets HTLC, vesting, withdraw and permissions act from the current account objects', () => {
    const htlc = read('../apps/manage/src/pages/Htlc.tsx');
    expect(htlc).toContain("t('我收到的（可兑付）', 'Received (can redeem)')");
    expect(htlc).toContain("t('我发出的（可延长）', 'Sent (can extend)')");
    expect(htlc).not.toContain("['redeem', t('兑付', 'Redeem')]");
    expect(htlc).toContain('loadSavedPreimages(s.network, s.viewed.id)');
    expect(htlc).toContain("t('显示', 'Show')");
    const gov = read('../apps/manage/src/pages/Governance.tsx');
    expect(gov).toContain("t('我的锁仓票', 'My lock tickets')");
    expect(gov).not.toContain("['vesting', t('锁仓余额', 'Vesting balances')]");
    expect(gov).toContain('DateTimeField');
    expect(gov).toContain('loadCommitteeMember');
    expect(gov).toContain("t('治理 / 投票', 'Governance / Voting')");
    expect(gov).toContain("t('保存更改', 'Save changes')");
    expect(gov).toContain("t('隐藏旧提案', 'Hide legacy proposals')");
    expect(gov).toContain('buildVoteAccountUpdate');
    expect(gov).toContain("s.go('overview', { mode: 'ltm' })");
    expect(gov).not.toContain("s.go('permissions', { mode: 'ltm' })");
    const vesting = read('../apps/manage/src/pages/Vesting.tsx');
    expect(vesting).toContain("t('锁仓余额', 'Vesting balances')");
    expect(vesting).toContain("t('创建锁仓余额', 'Create vesting balance')");
    expect(vesting).toContain('vesting_balance_withdraw');
    expect(vesting).toContain('DateTimeField');
    const withdraw = read('../apps/manage/src/pages/Withdraw.tsx');
    expect(withdraw).toContain('DateTimeField');
    expect(withdraw).toContain("t('每天', 'Daily')");
    expect(withdraw).toContain('withdraw-claim-open');
    expect(withdraw).toContain('chainTimeToLocalInput(r.periodStart)');
    const perm = read('../apps/manage/src/pages/Permissions.tsx');
    expect(perm).toContain('保存时只提交有改动的权限字段');
    expect(perm).toContain("tab === 'owner'");
    expect(perm).toContain("tab === 'whitelist'");
    expect(perm).toContain('账户白名单管理');
    expect(perm).toContain('custom-op-filter');
    expect(perm).toContain('custom-enabled');
    expect(perm).toContain('perm-reset');
    expect(perm).not.toContain('shortKey');
    expect(perm).not.toContain("t('终身会员', 'Lifetime member')");
    expect(perm).not.toContain('perm-ltm');
    expect(perm).toContain("s.go('overview', { mode: 'ltm' })");
    const auth = read('../apps/manage/src/components/auth.tsx');
    expect(auth).not.toContain('shortKey');
    expect(auth).toContain('perm-full-key');
    const proposals = read('../apps/manage/src/pages/Proposals.tsx');
    expect(proposals).toContain('proposal-vesting-list');
    expect(proposals).not.toContain('placeholder="1.13.x"');
    const overview = read('../apps/manage/src/pages/Overview.tsx');
    expect(overview).toContain("s.go('flash', { mode: 'mine' })");
    expect(overview).toContain("c.kind === 'offer' ? 'mine' : 'deals'");
    expect(overview).toContain('overview-ltm');
    expect(overview).toContain('id="overview-ltm"');
    expect(overview).toContain('ltm-already');
    expect(overview).toContain('account_upgrade');
    expect(overview).toContain('ltm-continue');
    expect(overview).toContain('useSubmitText');
    expect(overview).toContain("t('普通会员', 'Basic member')");
    expect(overview).toContain("t('终身会员', 'Lifetime member')");
    expect(overview).not.toContain('className="card" data-testid="overview-ltm"');
    expect(overview).not.toContain("t('查看当前账户的会员状态。升级后不必再缴年费。'");
    expect(overview).toContain('s.currency');
    expect(overview).not.toContain("useState<Fiat>('CNY')");
    expect(overview).not.toContain("onClick={() => setCurrency('CNY')}");
    expect(overview).not.toContain("onClick={() => setCurrency('USD')}");
    expect(overview).toContain('data-testid="overview-core"');
    expect(overview).not.toContain("t('锁仓票', 'Tickets')} ${formatAmount(lockedBts, 5)} BTS");
    expect(overview).not.toContain("t('总估值包含锁仓票中的 BTS。'");
    const app = read('../apps/manage/src/App.tsx');
    expect(app).toContain('className="top-right"');
    const prefs = read('../apps/manage/src/components/PrefsMenu.tsx');
    expect(prefs).toContain('data-testid="currency-select"');
    expect(prefs).toContain('USD');
    expect(prefs).toContain('CNY');
    const session = read('../apps/manage/src/lib/session.tsx');
    expect(session).toContain('readStoredCurrency');
    expect(session).toContain('setCurrency');
    expect(session).toContain('setProposeState((cur) => (cur.on ? { ...cur, on: false } : cur))');
    const valuation = read('../apps/manage/src/lib/valuation.ts');
    expect(valuation).toContain("=== 'CNY' ? 'CNY' : 'USD'");
    const propose = read('../apps/manage/src/components/propose.tsx');
    expect(propose).toContain('propose-active');
  });

  it('keeps HTLC preimages scoped to one account', () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: Storage }).localStorage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => { store.set(k, v); },
      removeItem: (k) => { store.delete(k); },
      clear: () => store.clear(),
      key: () => null,
      length: 0,
    };
    const parts = prepareHtlcHash({ algo: 'sha256', preimage: new Uint8Array(32).fill(9) });
    savePreimage('mainnet', '1.2.9', { hash: parts.preimageHash[1], preimage: parts.preimageHex!, algo: 'sha256', size: 32, savedAt: 'now' });
    savePreimage('mainnet', '1.2.8', { hash: 'aa', preimage: 'bb', algo: 'sha256', size: 1, savedAt: 'now' });
    expect(loadSavedPreimages('mainnet', '1.2.9')).toHaveLength(1);
    expect(loadSavedPreimages('mainnet', '1.2.9')[0]?.preimage).toBe(parts.preimageHex);
    expect(loadSavedPreimages('mainnet', '1.2.8')[0]?.preimage).toBe('bb');
  });
});
