// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { confirmAction, currentConfirm, resolveConfirm } from '../apps/manage/src/lib/confirm';
import { vestingPercentAmountText } from '../apps/manage/src/lib/vesting-ui';

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');

describe('manage redesign confirm queue', () => {
  it('opens an in-app confirm and resolves true or false', async () => {
    const first = confirmAction('确认删除这个流动池？此操作不可撤销。');
    expect(currentConfirm()?.danger).toBe(true);
    expect(currentConfirm()?.message).toContain('删除');
    resolveConfirm(false);
    await expect(first).resolves.toBe(false);
    expect(currentConfirm()).toBeNull();

    const second = confirmAction({ message: '继续？', danger: false, title: '请确认' });
    expect(currentConfirm()?.title).toBe('请确认');
    resolveConfirm(true);
    await expect(second).resolves.toBe(true);
  });
});

describe('manage redesign vesting percents', () => {
  it('slices withdrawable amounts by 25 / 50 / 75 / 100', () => {
    expect(vestingPercentAmountText('100000', 5, 25)).toBe('0.25');
    expect(vestingPercentAmountText('100000', 5, 50)).toBe('0.5');
    expect(vestingPercentAmountText('100000', 5, 100)).toBe('1');
  });
});

describe('manage redesign wiring', () => {
  it('strips node-console chrome and keeps bilingual consumer controls', () => {
    const app = read('../apps/manage/src/App.tsx');
    expect(app).toContain('command-palette-btn');
    expect(app).toContain('search-trigger');
    expect(app).toContain('readonly-badge');
    expect(app).toContain('ConfirmHost');
    expect(app).not.toContain('readonly-banner');
    expect(app).not.toContain('side-foot');
    expect(app).not.toContain('account-search');
    expect(app).not.toContain('搜索账户名或 1.2.x');
    expect(app).not.toContain('页面不接触私钥');

    const css = read('../apps/manage/src/styles.css');
    expect(css).toContain('text-transform: none');
    expect(css).not.toContain('text-transform: uppercase');
    expect(css).not.toContain('--chip-on: #12141a');
    expect(css).toContain('.action-drawer');
    expect(css).toContain('.confirm-mask');
    expect(css).toContain('@media (max-width: 520px)');

    const chain = read('../apps/manage/src/components/ChainStatus.tsx');
    expect(chain).toContain('chain-dot-btn');
    expect(chain).toContain('data-testid="head-block"');
    expect(chain).toContain('NodePanel');

    const ui = read('../apps/manage/src/components/ui.tsx');
    expect(ui).not.toContain('window.confirm');
    expect(ui).toContain('ConnectSubmit');
    expect(ui).toContain('连接钱包后操作');
    expect(ui).toContain('HelpTip');

    const drawer = read('../apps/manage/src/components/ActionDrawer.tsx');
    expect(drawer).toContain('Escape');
    expect(drawer).toContain('action-drawer-mask');

    const confirm = read('../apps/manage/src/components/ConfirmHost.tsx');
    expect(confirm).toContain('confirm-dialog');
    expect(confirm).toContain("e.key === 'Escape'");
    expect(confirm).toContain("e.key === 'Enter'");
  });

  it('moves inline forms into drawers and hides raw ids on main lists', () => {
    const vesting = read('../apps/manage/src/components/VestingBalances.tsx');
    expect(vesting).toContain('overview-vesting-drawer');
    expect(vesting).toContain('PercentRow');
    expect(vesting).not.toContain('row-sub">{item.id}');

    const pools = read('../apps/manage/src/pages/Pools.tsx');
    expect(pools).toContain('pool-lp-drawer');
    expect(pools).toContain('pool-row-action');
    expect(pools).toContain("t('添加流动性', 'Add liquidity')");
    expect(pools).not.toContain('className="primary" data-testid="pool-add-liquidity"');
    expect(pools).toContain('pool-v2-inline');

    const credit = read('../apps/manage/src/pages/Credit.tsx');
    expect(credit).toContain('credit-borrow-drawer');
    expect(credit).toContain('credit-repay-drawer');
    expect(credit).toContain('ConnectSubmit');

    const orders = read('../apps/manage/src/pages/Orders.tsx');
    expect(orders).toContain('orders-edit-drawer');
    expect(orders).not.toContain('on_fill 标记');

    const overview = read('../apps/manage/src/pages/Overview.tsx');
    expect(overview).not.toContain('<div className="row-sub">{b.id}</div>');
    expect(overview).not.toContain('{data.account.id}');

    const stable = read('../apps/manage/src/pages/Stablecoin.tsx');
    expect(stable).not.toContain('smartcoin-tips');
    expect(stable).not.toContain('【温馨提示】');
    expect(stable).toContain('HelpTip');
  });
});
