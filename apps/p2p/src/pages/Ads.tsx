import React, { useEffect, useMemo, useState } from 'react';
import { p2pConfig, resolveConfig } from '../lib/config';
import { isDisplayAuthority, requiredDeposit, sortAds, type ChainAuthority } from '../lib/listing';
import { BTS_ASSET, USD_ASSET } from '../lib/protocol';
import { loadAccounts, loadSnapshot, type ListedAd, type Snapshot } from '../lib/reader';
import { useT } from '../lib/i18n';

const PAY: Record<string, [string, string]> = {
  alipay: ['支付宝', 'Alipay'],
  wechat: ['微信', 'WeChat'],
  bank: ['银行卡', 'Bank'],
};

export function AdsPage() {
  const t = useT();
  const [side, setSide] = useState<'sell' | 'buy'>('sell');
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [accounts, setAccounts] = useState<Awaited<ReturnType<typeof loadAccounts>> | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    loadSnapshot(p2pConfig).then((next) => { if (alive) setSnap(next); }).catch((e: Error) => { if (alive) setError(e.message); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  const resolved = snap ? resolveConfig(p2pConfig, snap.published) : null;

  useEffect(() => {
    if (!snap?.node || !resolved?.platform) { setAccounts(null); return; }
    const ids = [...new Set(snap.ads.flatMap((ad) => [ad.account, ad.ad.deposit_account]))];
    let alive = true;
    loadAccounts(snap.node, ids).then((rows) => { if (alive) setAccounts(rows); }).catch(() => { if (alive) setAccounts(new Map()); });
    return () => { alive = false; };
  }, [snap, resolved?.platform]);

  const openCount = snap?.ads.filter((ad) => ad.ad.side === side && ad.ad.status === 'open').length ?? 0;
  const rows = useMemo(() => {
    if (!snap || !resolved?.platform || !accounts) return [];
    const visible = snap.ads.filter((ad) => passes(ad, resolved.platform!, resolved.arbiters, resolved.limits, accounts));
    return sortAds(visible.filter((ad) => ad.ad.side === side), side);
  }, [snap, resolved, accounts, side]);

  return (
    <section className="page" data-testid="ads-page">
      <div className="page-head">
        <div>
          <h1>{t('法币 P2P', 'Fiat P2P')}</h1>
          <p className="muted">{t('第一阶段只支持 CNY，交易币是 USD。这一页只读展示广告。', 'Phase one is CNY only, and the coin is USD. This page only lists ads.')}</p>
        </div>
        <div className="side-switch" role="tablist">
          <button type="button" className={side === 'sell' ? 'on' : ''} onClick={() => setSide('sell')} data-testid="side-sell">{t('商家出售', 'Merchants selling')}</button>
          <button type="button" className={side === 'buy' ? 'on' : ''} onClick={() => setSide('buy')} data-testid="side-buy">{t('商家收购', 'Merchants buying')}</button>
        </div>
      </div>
      {error ? <div className="banner bad" data-testid="load-error">{t('读取失败：', 'Could not read chain data: ')}{error}</div> : null}
      {resolved?.unconfigured ? (
        <div className="banner warn" data-testid="platform-unset">
          {t(
            `平台账户还没有配置，展示保证金的权限无法核对。链上目前有 ${openCount} 条${side === 'sell' ? '出售' : '收购'}广告，先不展示。`,
            `The platform account is not configured, so display-deposit authority cannot be checked. ${openCount} ${side} ad(s) were read and are hidden for now.`,
          )}
        </div>
      ) : null}
      {loading || rows.length > 0 || (resolved?.platform && !error) ? <div className="panel">
        {loading ? <p className="muted" data-testid="ads-loading">{t('正在从链上读取…', 'Reading chain data…')}</p> : null}
        {!loading && !error && resolved?.platform && accounts && rows.length === 0 ? <p className="muted" data-testid="ads-empty">{t('没有可展示的广告。', 'No ads to show.')}</p> : null}
        {rows.length ? (
          <table className="ads" data-testid="ads-table">
            <thead>
              <tr>
                <th>{t('商家', 'Merchant')}</th>
                <th>{t('价格', 'Price')}</th>
                <th className="r">{t('数量', 'Size')}</th>
                <th className="r">{t('单笔限额', 'Limits')}</th>
                <th>{t('付款方式', 'Payment')}</th>
                <th>{t('更新', 'Updated')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((ad) => (
                <tr key={ad.ref} data-testid="ad-row">
                  <td><b>{accounts?.get(ad.account)?.name ?? ad.account}</b><div className="muted small">{ad.account}</div></td>
                  <td>{ad.ad.price} <span className="muted">CNY/USD</span></td>
                  <td className="r">{units(ad.ad.total, 4)} USD</td>
                  <td className="r">{units(ad.ad.min, 4)} – {units(ad.ad.max, 4)}</td>
                  <td>{ad.ad.pay.map((id) => t(PAY[id]?.[0] ?? id, PAY[id]?.[1] ?? id)).join('、')}</td>
                  <td className="muted">{ad.updated ? new Date(ad.updated * 1000).toLocaleString() : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div> : null}
    </section>
  );
}

function passes(ad: ListedAd, platform: string, arbiters: readonly string[], limits: ReturnType<typeof resolveConfig>['limits'], accounts: Map<string, { owner: unknown; active: unknown; balances: { asset_id: string; amount: string }[] }>): boolean {
  if (ad.ad.status !== 'open') return false;
  if (arbiters.length && ad.ad.arbiters.some((item) => !arbiters.includes(item.arbiter) || (item.backup_arbiter != null && !arbiters.includes(item.backup_arbiter)))) return false;
  const deposit = accounts.get(ad.ad.deposit_account);
  const merchant = accounts.get(ad.account);
  if (!deposit || !merchant) return false;
  if (!isDisplayAuthority(deposit.owner as ChainAuthority, ad.account, platform) || !isDisplayAuthority(deposit.active as ChainAuthority, ad.account, platform)) return false;
  const bts = BigInt(deposit.balances.find((b) => b.asset_id === BTS_ASSET)?.amount ?? '0');
  if (bts < requiredDeposit(ad.ad, limits)) return false;
  if (ad.ad.side === 'sell') {
    const usd = BigInt(merchant.balances.find((b) => b.asset_id === USD_ASSET)?.amount ?? '0');
    if (usd < BigInt(ad.ad.total)) return false;
  }
  return true;
}

function units(amount: string, precision: number): string {
  const value = BigInt(amount);
  const scale = 10n ** BigInt(precision);
  const whole = value / scale;
  const frac = (value % scale).toString().padStart(precision, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
}

export function SoonPage({ page }: { page: string }) {
  const t = useT();
  const title = page === 'orders' ? t('我的订单', 'My orders') : page === 'merchant' ? t('商家后台', 'Merchant') : page === 'arbiter' ? t('仲裁人', 'Arbiter') : t('平台', 'Platform');
  return (
    <section className="page" data-testid="soon-page">
      <div className="page-head"><h1>{title}</h1></div>
      <div className="panel empty">
        <p>{t('下单、接单、付款和放币留到后续。这一步只读展示广告，也不发起链上交易。', 'Ordering, accepting, paying and releasing come later. This step only lists ads and does not submit transactions.')}</p>
      </div>
    </section>
  );
}
