import React, { useMemo, useState } from 'react';
import { createOrder } from '../lib/api';
import { cnyLimit, formatUsdAmount, usdToUnits, type PayMethod } from '../lib/format';
import type { Ad } from '../lib/types';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session-ctx';
import { useResolveAccountNames } from '../lib/account-names-ctx';
import { AccountLabel } from '../components/AccountLabel';

export function OrderDialog({ ad, user, loggedIn, onNeedLogin, onClose }: {
  ad: Ad;
  user: string | null;
  loggedIn: boolean;
  onNeedLogin: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  const session = useSession();
  const [usd, setUsd] = useState(formatUsdAmount(ad.min).replace(/,/g, ''));
  const [pay, setPay] = useState<PayMethod>(ad.pay[0] ?? 'alipay');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const units = usdToUnits(usd.replace(/,/g, ''));
  const fiat = units ? cnyLimit(units, ad.price) : null;
  useResolveAccountNames([ad.merchant, user, ad.trade_account]);

  const issues = useMemo(() => {
    const out: string[] = [];
    if (user && user === ad.merchant) out.push(t('不能给自己的广告下单', 'You cannot take your own ad'));
    if (!units) out.push(t('数量格式不正确', 'Invalid amount'));
    else if (BigInt(units) < BigInt(ad.min) || BigInt(units) > BigInt(ad.max)) out.push(t('超出单笔限额', 'Outside the order limits'));
    else if (BigInt(units) > BigInt(ad.remaining || ad.total)) out.push(t('广告剩余数量不足', 'The ad does not have enough remaining amount'));
    if (!ad.pay.includes(pay)) out.push(t('广告不支持这个付款方式', 'This payment method is not on the ad'));
    return out;
  }, [user, ad, units, pay, t]);

  async function placeOrder() {
    if (!user || !units || issues.length) return;
    setBusy(true);
    setMessage(null);
    try {
      if (!loggedIn) await onNeedLogin();
      const proof = await session.proof('create_order', { amount: units, extra: ad.id });
      const order = await createOrder({ ad_id: ad.id, amount: units, pay_method: pay, proof });
      location.hash = `#/order/${order.id}`;
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sheet-back" role="presentation" onMouseDown={onClose}>
      <form className="sheet" data-testid="order-dialog" onMouseDown={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); void placeOrder(); }}>
        <h2>{t('下单确认', 'Confirm order')}</h2>
        <p className="muted"><AccountLabel id={ad.merchant} href={`#/m/${ad.merchant}`} /></p>
        <label>{t('数量 USD', 'Amount USD')}<input value={usd} onChange={(e) => setUsd(e.target.value)} data-testid="order-usd" /></label>
        <div className="confirm-grid">
          <span>{t('价格', 'Price')}</span><b>￥ {ad.price}</b>
          <span data-testid="order-fiat-label">{ad.side === 'sell' ? t('应付 CNY', 'You pay CNY') : t('应收 CNY', 'You receive CNY')}</span><b data-testid="order-cny">{fiat ?? '—'} CNY</b>
          <span>{t('交易多签', 'Trade account')}</span><b><AccountLabel id={ad.trade_account} /></b>
        </div>
        <label>{t('付款方式', 'Payment')}
          <select value={pay} onChange={(e) => setPay(e.target.value as PayMethod)}>
            {ad.pay.map((id) => <option key={id} value={id}>{id === 'alipay' ? t('支付宝', 'Alipay') : id === 'wechat' ? t('微信', 'WeChat') : t('银行卡', 'Bank card')}</option>)}
          </select>
        </label>
        <p className="muted small">{t('下单后由订单服务冻结商家额度，随后进入待付款。', 'The order service freezes merchant quota, then the order waits for payment.')}</p>
        {!user ? <p className="hint warn-t">{t('请先连接钱包。', 'Connect the wallet first.')}</p> : null}
        {issues.length ? <ul className="issues" data-testid="order-issues">{issues.map((id) => <li key={id}>{id}</li>)}</ul> : null}
        {message ? <p className="hint warn-t">{message}</p> : null}
        <div className="sheet-actions">
          <button type="button" className="ghost" onClick={onClose}>{t('取消', 'Cancel')}</button>
          <button type="submit" className="trade-btn buy" disabled={!user || busy || issues.length > 0} data-testid="order-sign">{busy ? t('提交中…', 'Submitting…') : t('确认下单', 'Place order')}</button>
        </div>
      </form>
    </div>
  );
}
