import React, { useEffect, useState } from 'react';
import { getDepositAddress, getMerchantBalance, listMerchantAds, listOrders, saveMerchantAd, requestWithdrawal, submitWithdrawal } from '../lib/api';
import { p2pConfig } from '../lib/config';
import { loadAccounts, type AccountView } from '../lib/chain';
import { formatUsdAmount, usdToUnits, PAY_METHODS, type PayMethod } from '../lib/format';
import { isDisplayAuthority, isTradeAuthority, type ChainAuthority } from '../lib/listing';
import { statusLabel } from '../lib/labels';
import { transferOp, withdrawTarget } from '../lib/transfer';
import type { Ad, DepositAddress, MerchantBalance, Order } from '../lib/types';
import { useReloadClock } from '../lib/refresh';
import { useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';
import { useSession } from '../lib/session-ctx';
import { useResolveAccountNames } from '../lib/account-names-ctx';
import { AccountLabel } from '../components/AccountLabel';

const PAYS: PayMethod[] = [...PAY_METHODS];

export function MerchantPage() {
  const t = useT();
  const wallet = useWallet();
  const session = useSession();
  const me = wallet.account?.id ?? null;
  const [balance, setBalance] = useState<MerchantBalance | null>(null);
  const [deposit, setDeposit] = useState<DepositAddress | null>(null);
  const [ads, setAds] = useState<Ad[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [accounts, setAccounts] = useState<Map<string, AccountView> | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [withdraw, setWithdraw] = useState('');
  const [tick, bump] = useReloadClock();

  useEffect(() => {
    let alive = true;
    if (!me || !session.session) return;
    Promise.all([
      getMerchantBalance().catch(() => null),
      getDepositAddress().catch(() => null),
      listMerchantAds().catch(() => [] as Ad[]),
      listOrders().catch(() => [] as Order[]),
    ]).then(([bal, dep, mine, rows]) => {
      if (!alive) return;
      setBalance(bal);
      setDeposit(dep);
      setAds(mine.filter((ad) => ad.merchant === me));
      setOrders(rows.filter((order) => order.merchant === me));
    }).catch((e: Error) => { if (alive) setMessage(e.message); });
    return () => { alive = false; };
  }, [me, session.session, tick]);

  useEffect(() => session.subscribe((event) => {
    if (event.type === 'balance') setBalance(event.balance);
    if (event.type === 'order' && event.order.merchant === me) bump();
  }), [session, me, bump]);

  useEffect(() => {
    const ids = [me, balance?.trade_account, balance?.deposit_account, deposit?.trade_account, deposit?.deposit_account].filter((id): id is string => Boolean(id));
    if (!ids.length) return;
    loadAccounts(ids).then(setAccounts).catch(() => setAccounts(new Map()));
  }, [me, balance, deposit]);

  useResolveAccountNames([me, balance?.trade_account, balance?.deposit_account, deposit?.trade_account, ...orders.flatMap((order) => [order.user, order.buyer, order.seller])]);

  const tradeId = balance?.trade_account || deposit?.trade_account;
  const depositId = balance?.deposit_account || deposit?.deposit_account;
  const tradeAuth = tradeId ? accounts?.get(tradeId) : undefined;
  const depositAuth = depositId ? accounts?.get(depositId) : undefined;
  const tradeOk = Boolean(me && tradeAuth && isTradeAuthority(tradeAuth.active as ChainAuthority, me, p2pConfig.platformAccount, p2pConfig.arbiterAccount));
  const depositOk = Boolean(me && depositAuth && isDisplayAuthority(depositAuth.owner as ChainAuthority, me, p2pConfig.platformAccount) && isDisplayAuthority(depositAuth.active as ChainAuthority, me, p2pConfig.platformAccount));

  async function withdrawIdle() {
    if (!me || !balance) return;
    const units = usdToUnits(withdraw);
    if (!units) { setMessage(t('提现金额无效', 'Invalid withdrawal amount')); return; }
    setMessage(null);
    try {
      const draft = await requestWithdrawal(units, balance.asset);
      const target = withdrawTarget(balance.trade_account, me, units, balance.asset);
      const signed = draft.unsigned_transaction
        ? await wallet.signOnly({ transaction: draft.unsigned_transaction, signers: [me] })
        : await wallet.signOnly({ operations: [transferOp(target.from, target.to, target.amount, target.asset)], signers: [me] });
      const proof = await session.proof('withdraw', { amount: units });
      await submitWithdrawal({ id: draft.id, amount: units, asset: balance.asset, signed_transaction: signed.signed_transaction, proof });
      setMessage(t('提现部分签名已提交，等待平台节点补签广播。', 'Partial withdrawal signature submitted. Waiting for platform nodes to co-sign and broadcast.'));
      bump();
    } catch (e) { setMessage((e as Error).message); }
  }

  return (
    <section className="page" data-testid="merchant-page">
      <h1>{t('商家', 'Merchant')}</h1>
      {!me ? <p className="muted">{t('连接钱包后可以管理广告和处理订单。', 'Connect the wallet to manage ads and orders.')}</p> : null}
      {me && !session.session ? <p className="muted">{t('请先登录订单服务。', 'Log in to the order service first.')}</p> : null}
      {me && session.session ? (
        <>
          {balance?.halted ? <div className="banner warn" data-testid="merchant-halted">{t('该商家已熔断，暂停新订单和提现。', 'This merchant is halted. New orders and withdrawals are paused.')}</div> : null}
          <section className="split" data-testid="merchant-accounts">
            <div className="panel" data-testid="trade-account-panel">
              <h2>{t('固定交易多签账号', 'Fixed trade multisig')}</h2>
              <p>{tradeId ? <AccountLabel id={tradeId} /> : t('尚未分配', 'Not assigned')}</p>
              <p className="muted small">{tradeOk ? t('权限为商家 / 平台 / 仲裁 2-of-3', 'Authority is merchant / platform / arbiter 2-of-3') : t('链上权限尚未核对或与约定不符', 'On-chain authority is unchecked or does not match')}</p>
              <div className="confirm-grid">
                <span>{t('链上余额', 'On-chain')}</span><b>{formatUsdAmount(balance?.onchain_balance ?? '0')} USD</b>
                <span>{t('可用额度', 'Available')}</span><b data-testid="available-quota">{formatUsdAmount(balance?.available ?? '0')} USD</b>
                <span>{t('冻结额度', 'Frozen')}</span><b data-testid="frozen-quota">{formatUsdAmount(balance?.frozen ?? '0')} USD</b>
                <span>{t('处理中提现', 'Pending withdrawal')}</span><b>{formatUsdAmount(balance?.pending_withdrawals ?? '0')} USD</b>
              </div>
              <p className="muted small">{t('充值：从本人账号转入上述固定多签，不可逆后自动增加可用额度。', 'Deposit: transfer from your account to this fixed multisig. Available quota increases after irreversibility.')}</p>
              <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void withdrawIdle(); }}>
                <input value={withdraw} onChange={(e) => setWithdraw(e.target.value)} placeholder={t('提取空闲 USD', 'Withdraw idle USD')} data-testid="withdraw-amount" />
                <button type="submit" className="trade-btn sell" data-testid="withdraw-submit">{t('签名提现', 'Sign withdrawal')}</button>
              </form>
            </div>
            <div className="panel" data-testid="deposit-panel">
              <h2>{t('展示保证金账号', 'Display deposit account')}</h2>
              <p>{depositId ? <AccountLabel id={depositId} /> : t('尚未查到', 'Not found')}</p>
              <p>{scaleBts(balance?.deposit_balance ?? depositAuth?.balances.find((item) => item.asset_id === '1.3.0')?.amount ?? '0')} BTS</p>
              <p className="muted small">{depositOk ? t('白名单通过', 'Whitelist ok') : t('白名单未通过或尚未核对', 'Whitelist not verified')}</p>
              <p className="muted small">{t('展示保证金与交易多签分开记账，不参与买卖放币。', 'The display deposit is accounted separately from the trade multisig and is not used for releases.')}</p>
            </div>
          </section>
          <AdDesk ads={ads} onSaved={() => bump()} />
          <h2>{t('订单处理', 'Orders')}</h2>
          <table className="ads" data-testid="merchant-orders">
            <thead><tr><th>{t('订单', 'Order')}</th><th>{t('状态', 'Status')}</th><th /></tr></thead>
            <tbody>
              {orders.length === 0 ? <tr><td colSpan={3} className="muted">{t('没有待处理的订单。', 'No orders to handle.')}</td></tr> : null}
              {orders.map((order) => (
                <tr key={order.id}>
                  <td><a href={`#/order/${order.id}`}>{formatUsdAmount(order.amount)} USD</a><div className="muted small"><AccountLabel id={order.user} /></div></td>
                  <td>{t(statusLabel(order.status)[0], statusLabel(order.status)[1])}</td>
                  <td><a href={`#/order/${order.id}`}>{t('打开', 'Open')}</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
      {message ? <p className="hint">{message}</p> : null}
    </section>
  );
}

function scaleBts(amount: string): string {
  const value = BigInt(amount || '0');
  const whole = value / 100000n;
  const frac = (value % 100000n).toString().padStart(5, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
}

function AdDesk({ ads, onSaved }: { ads: Ad[]; onSaved: () => void }) {
  const t = useT();
  const [side, setSide] = useState<'sell' | 'buy'>('buy');
  const [price, setPrice] = useState('7.20');
  const [min, setMin] = useState('10');
  const [max, setMax] = useState('5000');
  const [total, setTotal] = useState('10000');
  const [pays, setPays] = useState<PayMethod[]>(['alipay', 'wechat', 'bank']);
  const [issue, setIssue] = useState<string | null>(null);

  async function save(status: 'open' | 'closed' = 'open', existing?: Ad) {
    const minU = usdToUnits(existing ? formatUsdAmount(existing.min).replace(/,/g, '') : min);
    const maxU = usdToUnits(existing ? formatUsdAmount(existing.max).replace(/,/g, '') : max);
    const totalU = usdToUnits(existing ? formatUsdAmount(existing.total).replace(/,/g, '') : total);
    if (!existing && (!minU || !maxU || !totalU)) { setIssue(t('数量格式无效', 'Invalid amount')); return; }
    if (!pays.length) { setIssue(t('至少选择一种付款方式', 'Choose at least one payment method')); return; }
    setIssue(null);
    if (status === 'closed' && existing) {
      await saveMerchantAd({ id: existing.id, action: 'offline' });
    } else {
      await saveMerchantAd({
        id: existing?.id,
        side: existing?.side ?? side,
        price: existing?.price ?? price,
        min: existing?.min ?? minU!,
        max: existing?.max ?? maxU!,
        total: existing?.total ?? totalU!,
        pay: existing?.pay ?? pays,
        status: 'open',
        asset: existing?.asset ?? '1.3.121',
        fiat: 'CNY',
      });
    }
    onSaved();
  }

  return (
    <section data-testid="ad-desk">
      <h2>{t('广告管理', 'Ads')}</h2>
      <ul className="ad-mine">
        {ads.map((ad) => (
          <li key={ad.id}>
            <span>{ad.side === 'buy' ? t('出售', 'Sell') : t('收购', 'Buy')} ￥ {ad.price} · {ad.status === 'open' ? t('上架', 'Open') : t('下架', 'Closed')}</span>
            {ad.status === 'open' ? <button type="button" className="ghost" data-testid="delist-ad" onClick={() => void save('closed', ad)}>{t('下架', 'Delist')}</button> : null}
          </li>
        ))}
      </ul>
      <form className="ad-form" data-testid="ad-form" onSubmit={(e) => { e.preventDefault(); void save('open').catch((err: Error) => setIssue(err.message)); }}>
        <label>{t('方向', 'Side')}<select value={side} onChange={(e) => setSide(e.target.value as 'sell' | 'buy')}><option value="buy">{t('出售 USD', 'Sell USD')}</option><option value="sell">{t('收购 USD', 'Buy USD')}</option></select></label>
        <label>{t('价格 CNY/USD', 'Price CNY per USD')}<input value={price} onChange={(e) => setPrice(e.target.value)} data-testid="ad-price" /></label>
        <label>{t('最小', 'Min')}<input value={min} onChange={(e) => setMin(e.target.value)} data-testid="ad-min" /></label>
        <label>{t('最大', 'Max')}<input value={max} onChange={(e) => setMax(e.target.value)} data-testid="ad-max" /></label>
        <label>{t('数量', 'Total')}<input value={total} onChange={(e) => setTotal(e.target.value)} data-testid="ad-total" /></label>
        <fieldset>
          <legend>{t('付款方式', 'Payment')}</legend>
          {PAYS.map((id) => (
            <label key={id}><input type="checkbox" checked={pays.includes(id)} onChange={() => setPays((cur) => cur.includes(id) ? cur.filter((item) => item !== id) : [...cur, id])} />{id === 'alipay' ? '支付宝' : id === 'wechat' ? '微信' : '银行卡'}</label>
          ))}
        </fieldset>
        {issue ? <p className="hint warn-t">{issue}</p> : null}
        <button type="submit" className="trade-btn buy" data-testid="save-ad">{t('发布广告', 'Publish ad')}</button>
      </form>
    </section>
  );
}
