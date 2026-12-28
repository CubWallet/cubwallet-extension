import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { receiveAssetNote } from '../src/ui/product-copy';

const read = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');

describe('extension UI cleanup: tips and hidden chain ids', () => {
  it('adds a bilingual help tip and a copyable chain-id note', () => {
    const kit = read('src/ui/kit.tsx');
    expect(kit).toContain('export function HelpTip');
    expect(kit).toContain('export function ChainIdNote');
    expect(kit).toContain('hint?: string');
    expect(read('src/lib/help-tip.tsx')).toContain('ⓘ');
    expect(read('src/lib/help-tip.tsx')).toContain('createPortal');
    const css = read('static/styles.css');
    expect(css).toContain('.help-tip');
    expect(css).toContain('.help-tip-pop');
    expect(css).toContain('.chain-id-note');
    expect(css).toContain('[data-theme="dark"]');
  });

  it('moves receive and permissions explanations into the title tip and hides the account id on receive', () => {
    const screens = read('src/ui/screens.tsx');
    expect(screens).toContain('hint={t(\'BitShares 用账户名收款');
    expect(screens).toContain('receive-copy-id');
    expect(screens).not.toContain('<div className="small muted">{a.id}</div>');
    expect(screens).toContain('hint={t(\'这些网站可以读取你授权的账户名并请求签名');
    expect(screens).not.toContain('<p className="small muted">{t(\'这些网站可以读取你授权的账户名并请求签名');
    expect(receiveAssetNote('BTS', 'zh')).toBe('当前资产：BTS');
    expect(receiveAssetNote('CNY', 'en')).toBe('Asset: CNY');
  });

  it('hides raw ids on main lists and keeps them in details or confirmation', () => {
    expect(read('src/ui/accounts.tsx')).not.toContain("{a.id}{a.watchOnly");
    expect(read('src/ui/accounts.tsx')).toContain('acct-copy-id');
    expect(read('src/ui/accounts.tsx')).toContain('<ChainIdNote id={a.id} />');
    expect(read('src/ui/vesting.tsx')).not.toContain('<span className="menu-sub">{r.id}</span>');
    expect(read('src/ui/vesting.tsx')).toContain('<ChainIdNote id={row.id} />');
    expect(read('src/ui/orders.tsx')).not.toContain('{expirationLabel(o.expiration)} · {o.id}');
    expect(read('src/ui/orders.tsx')).toContain('<ChainIdNote id={o.id} />');
    expect(read('src/ui/orders.tsx')).toContain('改单 ${o.id}');
    expect(read('src/ui/proposals.tsx')).not.toContain('<b>{p.id}</b>');
    expect(read('src/ui/proposals.tsx')).toContain('<ChainIdNote id={p.id} />');
    expect(read('src/ui/id-picker.tsx')).not.toContain("{c.sub ? `${c.sub} · ` : ''}{c.id}");
    expect(read('src/ui/home-defi.tsx')).not.toContain('{p.poolId} ·');
    expect(read('src/ui/send.tsx')).toContain('{account.id}');
    expect(read('src/ui/send.tsx')).toContain('{preview.to.id}');
    expect(read('src/ui/send.tsx')).not.toContain('{resolved.name} · {resolved.id}');
    expect(read('src/ui/history.tsx')).toContain('<CopyChip text={it.id} />');
    expect(read('src/ui/asset-detail.tsx')).toContain('{info.id}');
    expect(read('src/ui/swap.tsx')).toContain('swap-confirm-pool');
    expect(read('src/ui/swap.tsx')).not.toContain('未验证资产 ${mid}（${route.intermediate}）');
  });

  it('keeps decision warnings visible', () => {
    expect(read('src/ui/send.tsx')).toContain('send-entire-note');
    expect(read('src/ui/htlc.tsx')).toContain('htlc-redeem-warn');
    expect(read('src/ui/htlc.tsx')).toContain('兑付时原像会上链');
    expect(read('src/ui/asset-settle.tsx')).toContain('settle-global');
    expect(read('src/ui/defi.tsx')).toContain('借款和还款会放在同一笔交易里');
    expect(read('src/ui/swap.tsx')).toContain('swap-impact-warn');
    expect(read('src/ui/security.tsx')).toContain('owner-missing');
    expect(read('src/ui/onboarding.tsx')).toContain('ob-terms');
    expect(read('src/ui/help.tsx')).toContain('help-lock');
  });
});
