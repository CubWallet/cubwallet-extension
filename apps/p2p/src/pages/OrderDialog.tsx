import React, { useEffect, useMemo, useState } from 'react';
import { p2pConfig, resolveConfig, type ResolvedConfig } from '../lib/config';
import { cnyLimit, formatUsdAmount } from '../lib/listing';
import { blockedEscrows, ordersFromSnapshot, pickEscrow } from '../lib/orders';
import { platformStillControls, prepareOrder, usdToUnits, type AuthorityView } from '../lib/flow';
import { loadAccounts, loadSnapshot } from '../lib/reader';
import type { Limits, PayMethod } from '../lib/protocol';
import type { ListedAd } from '../lib/reader';
import type { OrderView } from '../lib/machine';
import { useT } from '../lib/i18n';
import type { Operation } from '../lib/wallet';
import { displayAccountName } from '../lib/account-names';
import { useResolveAccountNames } from '../lib/account-names-ctx';
import { AccountLabel } from '../components/AccountLabel';

const ISSUE: Record<string, [string, string]> = {
  self: ['不能给自己的广告下单', 'You cannot take your own ad'],
  whitelist: ['展示保证金或白名单未通过', 'Display deposit is not verified'],
  arbiter: ['请从广告接受的仲裁人里选择', 'Choose an arbiter the ad accepts'],
  rules: ['仲裁规则版本和广告不一致', 'Arbitration rules do not match the ad'],
  amount: ['数量格式不正确', 'Invalid amount'],
  limit: ['超出单笔限额', 'Outside the order limits'],
  balance: ['商家可用余额不足', 'Merchant available balance is too low'],
  escrow: ['没有可用的托管账户', 'No escrow account is available'],
  escrow_control: ['托管账户已经不由登记账户单独控制', 'Escrow is no longer controlled by the registrar alone'],
  pay: ['广告不支持这个付款方式', 'This payment method is not on the ad'],
  record: ['下单记录没有通过校验', 'The order record failed validation'],
};

export function OrderDialog({ ad, user, orders, resolved, headTime, merchantAvailable, whitelistOk, onClose, sign }: {
  ad: ListedAd;
  user: string | null;
  orders: readonly OrderView[];
  resolved: ResolvedConfig;
  headTime: number | null;
  merchantAvailable: bigint;
  whitelistOk: boolean;
  onClose: () => void;
  sign: (ops: Operation[]) => Promise<{ txid: string }>;
}) {
  const t = useT();
  const [usd, setUsd] = useState(formatUsdAmount(ad.ad.min));
  const [arbiter, setArbiter] = useState(ad.ad.arbiters[0]?.arbiter ?? '');
  const [pay, setPay] = useState<PayMethod>(ad.ad.pay[0] ?? 'alipay');
  const [escrow, setEscrow] = useState<{ id: string; controlled: boolean } | null>(null);
  const [escrowReady, setEscrowReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const units = usdToUnits(usd.replace(/,/g, ''));
  const now = headTime ?? Math.floor(Date.now() / 1000);

  useEffect(() => {
    let alive = true;
    const api = p2pConfig.apiUrls[0];
    if (!resolved.registrar || !api) { setEscrow(null); setEscrowReady(true); return; }
    pickEscrow(resolved.registrar, api, orders).then((found) => { if (alive) setEscrow(found); }).catch(() => { if (alive) setEscrow(null); }).finally(() => { if (alive) setEscrowReady(true); });
    return () => { alive = false; };
  }, [resolved.registrar, orders]);

  const prepared = useMemo(() => prepareOrder({
    ad: ad.ad, adRef: ad.ref, user: user ?? '', escrow: escrow?.id ?? null, escrowControlled: escrow?.controlled ?? false,
    arbiter, usdAmount: units ?? '0', payMethod: pay, whitelistOk, merchantAvailable, now,
    limits: resolved.limits, arbiterList: resolved.arbiters, rulesHash: resolved.rules ? `sha256:${resolved.rules.sha256}` : null,
  }), [ad, user, escrow, arbiter, units, pay, whitelistOk, merchantAvailable, now, resolved]);

  const preview = prepared.ok ? prepared.preview : null;
  const fiat = units ? cnyLimit(units, ad.ad.price) : null;
  useResolveAccountNames([ad.account, user, escrow?.id, ...ad.ad.arbiters.flatMap((item) => item.backup_arbiter ? [item.arbiter, item.backup_arbiter] : [item.arbiter])]);

  async function placeOrder() {
    if (!preview || !user) return;
    setBusy(true);
    setMessage(null);
    try {
      let next = preview;
      const api = p2pConfig.apiUrls[0];
      if (api && resolved.registrar) {
        const snap = await loadSnapshot(p2pConfig);
        const clock = snap.headTime ?? now;
        const ctx = { now: clock, platform: resolved.platform, foundation: resolved.foundation, arbiters: resolved.arbiters, ratingPublisher: resolved.ratingPublisher, limits: resolved.limits };
        let rows = snap.customOps.length ? await ordersFromSnapshot(snap, ctx) : orders;
        const exclude = new Set<string>();
        let chosen = preview.escrow;
        let usedClock = clock;
        let latestSnap = snap;
        let latest = resolved;
        let ok = await escrowStillFree(api, resolved.registrar, chosen, rows, usedClock);
        while (!ok) {
          exclude.add(chosen);
          const again = await pickEscrow(latest.registrar, api, rows, fetch, usedClock, Math.random, exclude);
          if (!again || exclude.has(again.id)) { setMessage(t('没有还能用的托管账户，请再试一次。', 'No escrow account is still free. Try again.')); return; }
          chosen = again.id;
          latestSnap = await loadSnapshot(p2pConfig);
          usedClock = latestSnap.headTime ?? usedClock;
          latest = resolveConfig(p2pConfig, latestSnap.published);
          const latestCtx = { now: usedClock, platform: latest.platform, foundation: latest.foundation, arbiters: latest.arbiters, ratingPublisher: latest.ratingPublisher, limits: latest.limits };
          rows = latestSnap.customOps.length ? await ordersFromSnapshot(latestSnap, latestCtx) : rows;
          ok = await escrowStillFree(api, latest.registrar ?? resolved.registrar, chosen, rows, usedClock);
        }
        if (chosen !== preview.escrow) {
          const freshAd = latestSnap.ads.find((item) => item.ref === ad.ref)?.ad;
          if (!freshAd) { setMessage(t('这张广告已经变化或下架，请重新打开。', 'This ad changed or was delisted. Open it again.')); return; }
          const rebuilt = prepareOrder({
            ad: freshAd, adRef: ad.ref, user, escrow: chosen, escrowControlled: true, arbiter, usdAmount: units ?? '0', payMethod: pay, whitelistOk, merchantAvailable, now: usedClock,
            limits: latest.limits, arbiterList: latest.arbiters, rulesHash: latest.rules ? `sha256:${latest.rules.sha256}` : null,
          });
          if (!rebuilt.ok) { setMessage(t('没有还能用的托管账户，请再试一次。', 'No escrow account is still free. Try again.')); return; }
          next = rebuilt.preview;
        }
      }
      const result = await sign(next.operations);
      if (result.txid) location.hash = `#/order/${result.txid}`;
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
        <p className="muted"><AccountLabel id={ad.account} href={`#/m/${ad.account}`} /></p>
        <label>{t('数量 USD', 'Amount USD')}<input value={usd} onChange={(e) => setUsd(e.target.value)} data-testid="order-usd" /></label>
        <div className="confirm-grid">
          <span>{t('价格', 'Price')}</span><b>￥ {ad.ad.price}</b>
          <span data-testid="order-fiat-label">{ad.ad.side === 'sell' ? t('应付 CNY', 'You pay CNY') : t('应收 CNY', 'You receive CNY')}</span><b data-testid="order-cny">{fiat ?? '—'} CNY</b>
          <span>{t('用户保证金', 'Your bond')}</span><b>{btsLabel(resolved.limits)} BTS</b>
          <span>{t('仲裁规则', 'Rules')}</span><b>v{ad.ad.arb_rules_ver}</b>
        </div>
        <label>{t('仲裁人', 'Arbiter')}
          <select value={arbiter} onChange={(e) => setArbiter(e.target.value)} data-testid="order-arbiter">
            {ad.ad.arbiters.map((item) => <option key={item.arbiter} value={item.arbiter}>{displayAccountName(item.arbiter)}{item.backup_arbiter ? ` / ${displayAccountName(item.backup_arbiter)}` : ''}</option>)}
          </select>
        </label>
        <label>{t('付款方式', 'Payment')}
          <select value={pay} onChange={(e) => setPay(e.target.value as PayMethod)}>
            {ad.ad.pay.map((id) => <option key={id} value={id}>{id === 'alipay' ? t('支付宝', 'Alipay') : id === 'wechat' ? t('微信', 'WeChat') : t('银行卡', 'Bank card')}</option>)}
          </select>
        </label>
        <p className="muted small" data-testid="escrow-note">
          {!resolved.registrar ? t('托管账户暂不可用。', 'Escrow is unavailable.') : !escrowReady ? t('正在查找登记账户的托管账户…', 'Looking for a registrar escrow…') : escrow?.controlled ? <>{t('托管账户', 'Escrow')} <AccountLabel id={escrow.id} /></> : t('没有仍由登记账户单独控制的托管账户。账户要由登记账户预先创建并公布，这一页不能创建或分配。', 'No escrow is still controlled by the registrar alone. The registrar must create and publish one. This page cannot create or assign it.')}
        </p>
        {!user ? <p className="hint warn-t">{t('请先连接钱包。', 'Connect the wallet first.')}</p> : null}
        {!prepared.ok ? <ul className="issues" data-testid="order-issues">{prepared.issues.map((id) => <li key={id}>{t(ISSUE[id]?.[0] ?? id, ISSUE[id]?.[1] ?? id)}</li>)}</ul> : null}
        {message ? <p className="hint warn-t">{message}</p> : null}
        <div className="sheet-actions">
          <button type="button" className="ghost" onClick={onClose}>{t('取消', 'Cancel')}</button>
          <button type="submit" className="trade-btn buy" disabled={!prepared.ok || !user || busy} data-testid="order-sign">{busy ? t('等待钱包…', 'Waiting for wallet…') : t('请钱包签名', 'Sign in wallet')}</button>
        </div>
      </form>
    </div>
  );
}

async function escrowStillFree(api: string, registrar: string, id: string, orders: readonly import('../lib/machine').OrderView[], now: number): Promise<boolean> {
  if (blockedEscrows(orders, now).has(id)) return false;
  const accounts = await loadAccounts(api, [id]).catch(() => null);
  const account = accounts?.get(id);
  return platformStillControls(account?.owner as AuthorityView | undefined, registrar) && platformStillControls(account?.active as AuthorityView | undefined, registrar);
}

function btsLabel(limits: Limits): string {
  const whole = BigInt(limits.bond) / 100000n;
  return whole.toString();
}
