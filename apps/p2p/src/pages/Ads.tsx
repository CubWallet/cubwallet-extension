import React, { useEffect, useMemo, useRef, useState } from 'react';
import { p2pConfig, resolveConfig } from '../lib/config';
import { unescrowedSellUsd } from '../lib/flow';
import { adMatchesFilters, cnyLimit, formatUsdAmount, isDisplayAuthority, merchantCredit, parseAmountFilter, payWindowLabel, remainingAmount, requiredDeposit, sortAds, type ChainAuthority } from '../lib/listing';
import type { OrderView } from '../lib/machine';
import { ordersFromSnapshot } from '../lib/orders';
import { BTS_ASSET, USD_ASSET, type PayMethod } from '../lib/protocol';
import { loadAccounts, loadSnapshot, type ListedAd, type Snapshot } from '../lib/reader';
import { useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';
import { displayAccountName } from '../lib/account-names';
import { useResolveAccountNames } from '../lib/account-names-ctx';
import { AccountLabel, AccountNameList } from '../components/AccountLabel';
import { OrderDialog } from './OrderDialog';
import { useReloadClock } from '../lib/refresh';

/** 买入 = 商家出售 USD；卖出 = 商家收购 USD。 */
type Intent = 'buy' | 'sell';
const PAY_LABEL: Record<PayMethod, [string, string]> = {
  alipay: ['支付宝', 'Alipay'],
  wechat: ['微信', 'WeChat'],
  bank: ['银行卡', 'Bank card'],
};

export function AdsPage() {
  const t = useT();
  const [intent, setIntent] = useState<Intent>('buy');
  const [amount, setAmount] = useState('');
  const [pay, setPay] = useState<PayMethod | ''>('');
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [accounts, setAccounts] = useState<Awaited<ReturnType<typeof loadAccounts>> | null>(null);
  const [orders, setOrders] = useState<OrderView[] | null>(null);
  const [ordering, setOrdering] = useState<ListedAd | null>(null);
  const wallet = useWallet();
  const [tick] = useReloadClock();
  const snapRef = useRef(snap);
  snapRef.current = snap;

  useEffect(() => {
    let alive = true;
    setError(null);
    setLoading((current) => current && snapRef.current == null);
    loadSnapshot(p2pConfig, fetch, new Date(), {
      onPartial: (next) => { if (alive) { setSnap(next); setLoading(false); } },
    }).then((next) => { if (alive) setSnap(next); }).catch((e: Error) => { if (alive) setError(e.message); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [tick]);

  const resolved = useMemo(() => (snap ? resolveConfig(p2pConfig, snap.published) : null), [snap]);
  const adSide = intent === 'buy' ? 'sell' : 'buy';

  useEffect(() => {
    if (!snap?.node || !resolved?.platform) { setAccounts(null); return; }
    const ids = [...new Set(snap.ads.flatMap((ad) => [ad.account, ad.ad.deposit_account, ...ad.ad.arbiters.flatMap((item) => item.backup_arbiter ? [item.arbiter, item.backup_arbiter] : [item.arbiter])]))];
    let alive = true;
    loadAccounts(snap.node, ids).then((rows) => { if (alive) setAccounts(rows); }).catch(() => { if (alive) setAccounts(new Map()); });
    return () => { alive = false; };
  }, [snap, resolved?.platform]);

  useEffect(() => {
    if (!snap || !resolved) return;
    let alive = true;
    const clock = snap.headTime ?? Math.floor(Date.now() / 1000);
    ordersFromSnapshot(snap, { now: clock, platform: resolved.platform, foundation: resolved.foundation, arbiters: resolved.arbiters, ratingPublisher: resolved.ratingPublisher, limits: resolved.limits }).then((rows) => { if (alive) setOrders(rows); }).catch(() => { if (alive) setOrders([]); });
    return () => { alive = false; };
  }, [snap, resolved]);
  const openCount = snap?.ads.filter((ad) => ad.ad.side === adSide && ad.ad.status === 'open').length ?? 0;
  useResolveAccountNames(snap?.ads.flatMap((ad) => [ad.account, ...ad.ad.arbiters.flatMap((item) => item.backup_arbiter ? [item.arbiter, item.backup_arbiter] : [item.arbiter])]) ?? []);
  const rows = useMemo(() => {
    if (!snap || !resolved?.platform || !accounts) return [];
    const visible = snap.ads.filter((ad) => ad.ad.side === adSide && passes(ad, resolved.platform!, resolved.arbiters, resolved.limits, accounts) && adMatchesFilters(ad.ad, { pay }));
    const amountCents = parseAmountFilter(amount);
    const priced = amountCents == null ? visible : visible.filter((ad) => adMatchesFilters(ad.ad, { amountCents }));
    return sortAds(priced, adSide);
  }, [snap, resolved, accounts, adSide, pay, amount]);

  const amountInvalid = amount.trim() !== '' && parseAmountFilter(amount) === null;
  const payAll = intent === 'buy' ? t('所有支付方式', 'All payment methods') : t('所有收款方式', 'All receiving methods');

  return (
    <section className="page board" data-testid="ads-page">
      <h1 className="sr">{intent === 'buy' ? t('买入 USD', 'Buy USD') : t('卖出 USD', 'Sell USD')}</h1>
      <div className="trade-row">
        <div className="trade-switch" role="tablist">
          <button type="button" className={intent === 'buy' ? 'on' : ''} onClick={() => setIntent('buy')} data-testid="intent-buy">{t('买入', 'Buy')}</button>
          <button type="button" className={intent === 'sell' ? 'on' : ''} onClick={() => setIntent('sell')} data-testid="intent-sell">{t('卖出', 'Sell')}</button>
        </div>
        <span className="asset-tab" data-testid="asset-usd">USD</span>
      </div>
      <div className="filter-row">
        <label className="field amount-field">
          <span className="sr">{t('交易金额', 'Amount')}</span>
          <input value={amount} inputMode="decimal" placeholder={t('交易金额', 'Amount')} onChange={(e) => setAmount(e.target.value)} data-testid="amount-filter" />
        </label>
        <label className="field fiat-field">
          <span className="sr">{t('法币', 'Fiat')}</span>
          <select value="CNY" disabled data-testid="fiat-cny"><option>CNY</option></select>
        </label>
        <label className="field pay-field">
          <span className="sr">{payAll}</span>
          <select value={pay} onChange={(e) => setPay(e.target.value as PayMethod | '')} data-testid="pay-filter">
            <option value="">{payAll}</option>
            {(Object.keys(PAY_LABEL) as PayMethod[]).map((id) => <option key={id} value={id}>{t(PAY_LABEL[id][0], PAY_LABEL[id][1])}</option>)}
          </select>
        </label>
        <span className="grow" />
        <label className="sort-field">{t('排序方式', 'Sort')}<select value="price" disabled data-testid="sort-price"><option value="price">{t('价格', 'Price')}</option></select></label>
      </div>
      {amountInvalid ? <p className="hint warn-t" data-testid="amount-invalid">{t('交易金额请填写 CNY，最多两位小数。', 'Enter the amount in CNY, with at most two decimal places.')}</p> : null}
      {error ? <div className="banner bad" data-testid="load-error">{t('读取失败：', 'Could not read chain data: ')}{error}</div> : null}
      {snap?.esPending ? <p className="hint" data-testid="es-pending">{t('广告已列出，正在补齐链上时间和订单记录…', 'Ads are listed. Filling in chain times and order records…')}</p> : null}
      {resolved?.unconfigured ? (
        <div className="banner warn" data-testid="platform-unset">
          {t(
            `平台账户还没设置，暂时不能核对商家的展示保证金，这 ${openCount} 条广告先不列出。`,
            `The platform account is not set yet, so display deposits cannot be checked. ${openCount} ad(s) stay hidden.`,
          )}
        </div>
      ) : null}
      <table className="ads" data-testid="ads-table">
        <thead>
          <tr>
            <th>{t('广告方', 'Advertiser')}</th>
            <th>{t('价格', 'Price')}</th>
            <th>{t('数量/订单限额', 'Available / Limit')}</th>
            <th>{t('支付方式', 'Payment')}</th>
            <th className="trade-col">{t('交易', 'Trade')}</th>
          </tr>
        </thead>
        <tbody>
          {loading ? <tr><td colSpan={5} className="muted" data-testid="ads-loading">{t('正在从链上读取…', 'Reading chain data…')}</td></tr> : null}
          {!loading && rows.length === 0 ? <tr><td colSpan={5} className="muted" data-testid="ads-empty">{t('暂无广告', 'No ads')}</td></tr> : null}
          {rows.map((ad) => {
            const resolved = displayAccountName(ad.account);
            const name = resolved !== ad.account ? resolved : (accounts?.get(ad.account)?.name || ad.account);
            const credit = orders ? merchantCredit(orders, ad.account, snap?.headTime ?? 0) : null;
            const minCny = cnyLimit(ad.ad.min, ad.ad.price);
            const maxCny = cnyLimit(ad.ad.max, ad.ad.price);
            const left = remainingAmount(ad.ad.total, (orders ?? []).map((order) => ({ ad: order.order.ad, amount: order.order.amount.amount, state: order.state })), ad.ref);
            return (
              <tr key={ad.ref} data-testid="ad-row">
                <td>
                  <div className="who">
                    <span className="avatar" aria-hidden="true">{avatarChar(name)}</span>
                    <div>
                      <div className="who-name"><AccountLabel id={ad.account} href={`#/m/${ad.account}`} /></div>
                      <div className="muted small">{credit ? credit.trades : '—'} {t('成交量', 'trades')} | {credit?.rate == null ? '—' : `${(credit.rate * 100).toFixed(2)}%`} {t('成交率', 'completion')}</div>
                      <div className="muted small">{t('仲裁人', 'Arbiters')} {ad.ad.arbiters.map((item, index) => (
                        <span key={`${item.arbiter}-${index}`}>{index ? '、' : ''}<AccountNameList ids={item.backup_arbiter ? [item.arbiter, item.backup_arbiter] : [item.arbiter]} /></span>
                      ))}</div>
                    </div>
                  </div>
                  <div className="pay-time muted small">{payWindowLabel(ad.ad.pay_secs)}</div>
                </td>
                <td><div className="price-lg">￥ {ad.ad.price}</div></td>
                <td>
                  <div>{formatUsdAmount(left.toString())} USD</div>
                  <div className="muted small">{minCny ?? '—'} CNY - {maxCny ?? '—'} CNY</div>
                </td>
                <td>
                  <div className="pay-list">
                    {ad.ad.pay.map((id) => (
                      <span key={id} className="pay-item"><i className={`pay-bar ${id}`} />{t(PAY_LABEL[id][0], PAY_LABEL[id][1])}</span>
                    ))}
                  </div>
                </td>
                <td className="trade-col">
                  <button type="button" className={`trade-btn ${intent}`} data-testid="trade-btn" onClick={() => setOrdering(ad)}>
                    {intent === 'buy' ? t('购买 USD', 'Buy USD') : t('出售 USD', 'Sell USD')}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {ordering && resolved ? <OrderDialog ad={ordering} user={wallet.account?.id ?? null} orders={orders ?? []} resolved={resolved} headTime={snap?.headTime ?? null} merchantAvailable={merchantRoom(ordering, accounts, orders ?? [])} whitelistOk={passes(ordering, resolved.platform ?? '', resolved.arbiters, resolved.limits, accounts ?? new Map())} onClose={() => setOrdering(null)} sign={wallet.sign} /> : null}
    </section>
  );
}

function merchantRoom(ad: ListedAd, accounts: Awaited<ReturnType<typeof loadAccounts>> | null, orders: readonly OrderView[]): bigint {
  if (ad.ad.side !== 'sell') return BigInt(ad.ad.total);
  const balance = BigInt(accounts?.get(ad.account)?.balances.find((item) => item.asset_id === USD_ASSET)?.amount ?? '0');
  const left = balance - unescrowedSellUsd(orders, ad.account);
  return left > 0n ? left : 0n;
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

function avatarChar(name: string): string {
  const trimmed = name.trim();
  return trimmed ? [...trimmed][0]! : '?';
}

export function SoonPage({ page }: { page: string }) {
  const t = useT();
  const title = page === 'orders' ? t('订单', 'Orders') : page === 'merchant' ? t('商家', 'Merchant') : page === 'arbiter' ? t('仲裁', 'Arbiter') : t('平台', 'Platform');
  return (
    <section className="page" data-testid="soon-page">
      <div className="page-head"><h1>{title}</h1></div>
      <div className="panel empty">
        <p>{t('没有这个页面。', 'This page does not exist.')}</p>
      </div>
    </section>
  );
}
