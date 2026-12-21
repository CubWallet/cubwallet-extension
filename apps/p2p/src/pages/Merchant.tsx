import React, { useEffect, useMemo, useState } from 'react';
import { p2pConfig, resolveConfig, type ResolvedConfig } from '../lib/config';
import { acceptOp, adDraft, adStorageOp, declineOp, escrowControl, escrowInOps, extraRefunds, merchantBondOp, proposalDeadline, releaseProposal, remainSecs, reserveShort, unescrowedSellUsd, usdToUnits, type AuthorityView } from '../lib/flow';
import { useReloadClock } from '../lib/refresh';
import { fiatWords, formatRemain, STATUS_LABEL } from '../lib/labels';
import { cnyLimit, formatUsdAmount, isDisplayAuthority, merchantCredit, remainingAmount, type ChainAuthority } from '../lib/listing';
import type { OrderView } from '../lib/machine';
import { loadOrdersFor, ordersFromSnapshot } from '../lib/orders';
import { BTS_ASSET, USD_ASSET, decodeRecord, fiatCents, formatFiat, type AdRecord, type PayMethod } from '../lib/protocol';
import { loadAccounts, loadSnapshot, type ListedAd, type Snapshot } from '../lib/reader';
import { useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';
import { displayAccountName } from '../lib/account-names';
import { useResolveAccountNames } from '../lib/account-names-ctx';
import { AccountLabel } from '../components/AccountLabel';
import { AuthorityNote, CancelControls, ProposalButtons, RefundControl, authorityIssue, guardEnding } from './OrderTools';
import { delistAllOp, depositRefundProposal } from '../lib/later';
import { lookupMerchantDeposit, reconcileArbiterChoice, type MerchantDeposit } from '../lib/merchant-desk';

const PAYS: PayMethod[] = ['alipay', 'wechat', 'bank'];

export function MerchantPage() {
  const t = useT();
  const wallet = useWallet();
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [accounts, setAccounts] = useState<Awaited<ReturnType<typeof loadAccounts>> | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [message, setMessage] = useState<string | null>(null);
  const [depositHint, setDepositHint] = useState<MerchantDeposit | null>(null);
  const me = wallet.account?.id ?? null;
  const [tick, bump] = useReloadClock();

  useEffect(() => {
    const timer = setInterval(() => setNow((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let alive = true;
    if (!me) return;
    loadSnapshot(p2pConfig, fetch, new Date(), {
      onPartial: (partial) => { if (alive) setSnap(partial); },
    }).then(async (next) => {
      if (!alive) return;
      setSnap(next);
      const resolved = resolveConfig(p2pConfig, next.published);
      const clock = next.headTime ?? Math.floor(Date.now() / 1000);
      setNow(clock);
      const ctx = { now: clock, platform: resolved.platform, foundation: resolved.foundation, arbiters: resolved.arbiters, ratingPublisher: resolved.ratingPublisher, limits: resolved.limits };
      const loaded = next.customOps.length ? { orders: await ordersFromSnapshot(next, ctx), partyGap: false } : await loadOrdersFor([me], ctx);
      const mineOrders = loaded.orders.filter((order) => order.parties.merchant === me);
      if (alive && loaded.partyGap) setMessage(t('对方账户的记录没读全。只写在那些账户上的订单可能没列出来。', 'The other account’s records could not be read. Orders that exist only on those accounts may be missing.'));
      if (alive) setOrders(mineOrders);
      const depositIds = next.ads.filter((ad) => ad.account === me).map((ad) => ad.ad.deposit_account);
      const escrowIds = mineOrders.map((order) => order.order.escrow);
      if (next.node) loadAccounts(next.node, [...new Set([me, ...depositIds, ...escrowIds])]).then((found) => { if (alive) setAccounts(found); }).catch(() => {});
    }).catch((e: Error) => { if (alive) setMessage(e.message); });
    return () => { alive = false; };
  }, [me, tick]);

  const resolved = snap ? resolveConfig(p2pConfig, snap.published) : null;
  const mine = snap?.ads.filter((ad) => ad.account === me) ?? [];
  const mineKey = mine.map((ad) => `${ad.ref}:${ad.ad.deposit_account}:${ad.ad.deposit_ref}:${ad.ad.ts}`).join('|');
  const credit = merchantCredit(orders, me ?? '', now);
  const usd = BigInt(accounts?.get(me ?? '')?.balances.find((item) => item.asset_id === USD_ASSET)?.amount ?? '0');
  const reserved = unescrowedSellUsd(orders, me ?? '');
  const sellNeed = mine.filter((ad) => ad.ad.side === 'sell' && ad.ad.status === 'open').reduce((sum, ad) => sum + remainingAmount(ad.ad.total, orders.map((order) => ({ ad: order.order.ad, amount: order.order.amount.amount, state: order.state })), ad.ref), 0n);
  const low = usd < sellNeed + reserved;
  useResolveAccountNames([
    me,
    depositHint?.account,
    ...mine.map((ad) => ad.ad.deposit_account),
    ...(resolved?.arbiters ?? []),
    ...orders.flatMap((order) => [order.parties.user, order.order.escrow, ...extraRefunds(order, resolved?.registrar ?? null).map((row) => row.to)]),
  ]);

  useEffect(() => {
    let alive = true;
    const api = snap?.node ?? p2pConfig.apiUrls[0];
    if (!me || !resolved || !api) { setDepositHint(null); return; }
    lookupMerchantDeposit({ merchant: me, platform: resolved.platform, ads: mine, ops: snap?.customOps ?? [], apiUrl: api }).then((found) => {
      if (!alive) return;
      setDepositHint(found);
      if (found && snap?.node) loadAccounts(snap.node, [found.account]).then((rows) => {
        if (!alive) return;
        setAccounts((current) => {
          const next = new Map(current ?? []);
          for (const [id, row] of rows) next.set(id, row);
          return next;
        });
      }).catch(() => undefined);
    }).catch(() => { if (alive) setDepositHint(null); });
    return () => { alive = false; };
  }, [me, resolved?.platform, snap, mineKey]);

  async function send(ops: [string, Record<string, unknown>][]) {
    setMessage(null);
    try { await wallet.sign(ops); setMessage(t('已提交给钱包。', 'Sent to the wallet.')); bump(); }
    catch (e) { setMessage((e as Error).message); }
  }

  return (
    <section className="page" data-testid="merchant-page">
      <h1>{t('商家', 'Merchant')}</h1>
      {!me ? <p className="muted">{t('连接钱包后可以管理广告和处理订单。', 'Connect the wallet to manage ads and orders.')}</p> : null}
      {me && resolved ? (
        <>
          <p data-testid="merchant-credit">{credit.trades} {t('成交量', 'trades')} | {credit.rate == null ? '—' : `${(credit.rate * 100).toFixed(2)}%`} {t('成交率', 'completion')}</p>
          {low ? <div className="banner warn" data-testid="low-balance">{t('余额不足：可用 USD 低于出售广告和已接受未转入的数量。', 'Balance is low: available USD is below open sell ads plus accepted orders not yet escrowed.')}</div> : null}
          <DepositPanel ads={mine} accounts={accounts} platform={resolved.platform} me={me} hint={depositHint} />
          <AdDesk me={me} ads={mine} resolved={resolved} now={now} onSign={send} depositHint={depositHint} />
          <h2>{t('订单处理', 'Orders')}</h2>
          <table className="ads" data-testid="merchant-orders">
            <thead><tr><th>{t('订单', 'Order')}</th><th>{t('状态', 'Status')}</th><th>{t('剩余', 'Left')}</th><th /></tr></thead>
            <tbody>
              {orders.length === 0 ? <tr><td colSpan={4} className="muted">{t('没有待处理的订单。', 'No orders to handle.')}</td></tr> : null}
              {orders.map((order) => {
                const left = order.state === 'ordered' ? remainSecs(order.orderTime, order.acceptSecs, now) : order.state === 'accepted' ? remainSecs(order.acceptTime, order.transferSecs, now) : null;
                const room = usd - reserved;
                const escrow = accounts?.get(order.order.escrow);
                const auth = order.state === 'ordered' ? authorityIssue(order, escrow?.owner, escrow?.active, resolved.registrar) : null;
                const short = order.state === 'ordered' && reserveShort(escrow?.balances.find((item) => item.asset_id === '1.3.0')?.amount, resolved.limits.escrowReserve);
                return (
                  <tr key={order.id}>
                    <td><a href={`#/order/${order.id}`}>{formatUsdAmount(order.order.amount.amount)} USD</a><div className="muted small"><AccountLabel id={order.parties.user} /> · {t(fiatWords(me, order.parties.fiatPayer, order.parties.coinSeller)[0], fiatWords(me, order.parties.fiatPayer, order.parties.coinSeller)[1])} {cnyLimit(order.order.amount.amount, order.order.price)}</div></td>
                    <td>{t(STATUS_LABEL[order.state][0], STATUS_LABEL[order.state][1])}</td>
                    <td>{formatRemain(left)}</td>
                    <td className="trade-col">
                      {order.state === 'ordered' && (left ?? 0) > 0 ? (
                        <>
                          <AuthorityNote code={short ? 'reserve' : auth} />
                          <button type="button" className="trade-btn buy" disabled={Boolean(auth) || short || (order.parties.side === 'sell' && room < BigInt(order.order.amount.amount))} data-testid="accept-order" onClick={() => { if (!auth && !short) void send([acceptOp(me, order.id, order.order.escrow, now)]); }}>{t('接受', 'Accept')}</button>
                          <button type="button" className="ghost" data-testid="decline-order" onClick={() => void send([declineOp(me, order.id, now)])}>{t('拒绝', 'Decline')}</button>
                        </>
                      ) : null}
                      {order.state === 'accepted' && order.parties.side === 'sell' ? <button type="button" className="trade-btn sell" data-testid="merchant-escrow" onClick={() => void send(escrowInOps(me, order.order.escrow, order.order.amount.amount, order.order.bond))}>{t('转入交易币和保证金', 'Transfer coins and bond')}</button> : null}
                      {order.state === 'accepted' && order.parties.side === 'buy' ? <button type="button" className="ghost" data-testid="merchant-bond" onClick={() => void send([merchantBondOp(me, order.order.escrow, order.order.bond)])}>{t('转入商家保证金', 'Transfer merchant bond')}</button> : null}
                      {order.state === 'paid' && order.parties.coinSeller === me ? <button type="button" className="trade-btn sell" data-testid="merchant-release" onClick={() => void guardEnding(resolved.archiveConflict ? null : resolved.archive, order.order.escrow, releaseProposal(me, order.order.escrow, order.parties.coinBuyer, order.parties.user, order.parties.merchant, order.order.amount.amount, order.order.bond, proposalDeadline(now), extraRefunds(order, resolved.registrar), resolved.archiveConflict ? null : resolved.archive), send, setMessage, t)}>{t('确认收款并创建放币提案', 'Confirm receipt and create release')}</button> : null}
                      {extraRefunds(order, resolved.registrar).length ? <p className="muted small">{t('另有不属于双方的转入，会按原路退回：', 'Other incoming amounts will be returned:')} {extraRefunds(order, resolved.registrar).map((row) => `${row.amount} ${row.asset} → ${displayAccountName(row.to)}`).join('，')}</p> : null}
                      <ProposalButtons order={order} me={me} registrar={resolved.registrar} archive={resolved.archiveConflict ? null : resolved.archive} control={escrowControl(escrow?.owner as AuthorityView | undefined, escrow?.active as AuthorityView | undefined, resolved.registrar, resolved.archiveConflict ? null : resolved.archive)} onSign={send} />
                      <CancelControls order={order} me={me} now={now} registrar={resolved.registrar} archive={resolved.archiveConflict ? null : resolved.archive} onSign={send} />
                      <RefundControl order={order} me={me} now={now} registrar={resolved.registrar} archive={resolved.archiveConflict ? null : resolved.archive} control={escrowControl(escrow?.owner as AuthorityView | undefined, escrow?.active as AuthorityView | undefined, resolved.registrar, resolved.archiveConflict ? null : resolved.archive)} onSign={send} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      ) : null}
      {message ? <p className="hint">{message}</p> : null}
    </section>
  );
}

function DepositPanel({ ads, accounts, platform, me, hint }: { ads: ListedAd[]; accounts: Awaited<ReturnType<typeof loadAccounts>> | null; platform: string | null; me: string; hint: MerchantDeposit | null }) {
  const t = useT();
  const depositId = hint?.account || ads[0]?.ad.deposit_account;
  const deposit = depositId ? accounts?.get(depositId) : undefined;
  const bts = deposit?.balances.find((item) => item.asset_id === BTS_ASSET)?.amount ?? '0';
  const ok = Boolean(platform && deposit && isDisplayAuthority(deposit.owner as ChainAuthority, me, platform) && isDisplayAuthority(deposit.active as ChainAuthority, me, platform));
  return (
    <section data-testid="deposit-panel">
      <h2>{t('展示保证金', 'Display deposit')}</h2>
      {!depositId ? <p className="muted">{t('还没有查到展示保证金账户。', 'No display-deposit account was found.')}</p> : (
        <p><AccountLabel id={depositId} /> · {scaleBts(bts)} BTS · {ok ? t('白名单通过', 'Whitelist ok') : t('白名单未通过', 'Whitelist not verified')}{hint?.ref ? ` · ${hint.ref}` : ''}</p>
      )}
    </section>
  );
}

function scaleBts(amount: string): string {
  const value = BigInt(amount || '0');
  const whole = value / 100000n;
  const frac = (value % 100000n).toString().padStart(5, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole.toString();
}

export function AdDesk({ me, ads, resolved, now, onSign, depositHint = null }: { me: string; ads: ListedAd[]; resolved: ResolvedConfig; now: number; onSign: (ops: [string, Record<string, unknown>][]) => Promise<void>; depositHint?: MerchantDeposit | null }) {
  const t = useT();
  const [keyName, setKey] = useState('a1');
  const [side, setSide] = useState<'sell' | 'buy'>('sell');
  const [price, setPrice] = useState('7.20');
  const [min, setMin] = useState('10');
  const [max, setMax] = useState('5000');
  const [total, setTotal] = useState('10000');
  const [pays, setPays] = useState<PayMethod[]>(['alipay', 'wechat', 'bank']);
  const initialChoice = reconcileArbiterChoice(resolved.arbiters);
  const [arbiter, setArbiter] = useState(initialChoice.arbiter);
  const [backup, setBackup] = useState(initialChoice.backup);
  const [deposit, setDeposit] = useState(ads[0]?.ad.deposit_account ?? depositHint?.account ?? '');
  const [depositRef, setDepositRef] = useState(ads[0]?.ad.deposit_ref ?? depositHint?.ref ?? '');
  const [depositTouched, setDepositTouched] = useState(false);
  const [depositRefTouched, setDepositRefTouched] = useState(false);
  const [issue, setIssue] = useState<string | null>(null);
  const nameTick = useResolveAccountNames([...resolved.arbiters, deposit, depositHint?.account]);

  useEffect(() => {
    const next = reconcileArbiterChoice(resolved.arbiters, { arbiter, backup });
    if (next.arbiter !== arbiter) setArbiter(next.arbiter);
    if (next.backup !== backup) setBackup(next.backup);
  }, [resolved.arbiters, arbiter, backup]);

  useEffect(() => {
    if (!depositTouched && !deposit && (ads[0]?.ad.deposit_account || depositHint?.account)) setDeposit(ads[0]?.ad.deposit_account || depositHint?.account || '');
    if (!depositRefTouched && !depositRef && (ads[0]?.ad.deposit_ref || depositHint?.ref)) setDepositRef(ads[0]?.ad.deposit_ref || depositHint?.ref || '');
  }, [ads, depositHint, deposit, depositRef, depositTouched, depositRefTouched]);

  const built = useMemo(() => buildAd({ me, keyName, side, price, min, max, total, pays, arbiter, backup, deposit, depositRef, resolved, now, ver: (ads.find((ad) => ad.key === keyName)?.ad.ad_ver ?? 0) + 1 }), [me, keyName, side, price, min, max, total, pays, arbiter, backup, deposit, depositRef, resolved, now, ads]);
  void nameTick;

  return (
    <section data-testid="ad-desk">
      <h2>{t('广告管理', 'Ads')}</h2>
      <ul className="ad-mine">
        {ads.map((ad) => (
          <li key={ad.ref}>
            <button type="button" className="ghost" data-testid="edit-ad" onClick={() => { const draft = adDraft(ad.ad); const choice = reconcileArbiterChoice(resolved.arbiters, { arbiter: draft.arbiter, backup: draft.backup }); setKey(ad.key); setSide(draft.side); setPrice(draft.price); setMin(draft.min); setMax(draft.max); setTotal(draft.total); setPays(draft.pays); setArbiter(choice.arbiter); setBackup(choice.backup); setDeposit(draft.deposit); setDepositRef(draft.depositRef); setDepositTouched(false); setDepositRefTouched(false); }}>{ad.ad.side === 'sell' ? t('出售', 'Sell') : t('收购', 'Buy')} ￥ {ad.ad.price}</button>
            <button type="button" className="ghost" data-testid="delist-ad" onClick={() => { const closed = { ...ad.ad, status: 'closed' as const, ad_ver: ad.ad.ad_ver + 1, ts: now }; const decoded = decodeRecord(closed, { limits: resolved.limits, foundation: resolved.foundation, arbiters: resolved.arbiters }); if (!decoded.ok || decoded.record.t !== 'ad') { setIssue(t('下架记录没有通过校验', 'Delist record failed validation')); return; } void onSign([adStorageOp(me, ad.key, decoded.record)]); }}>{t('下架', 'Delist')}</button>
          </li>
        ))}
      </ul>
      <form className="ad-form" data-testid="ad-form" onSubmit={(e) => { e.preventDefault(); if (!built.ok) { setIssue(built.issue); return; } setIssue(null); void onSign([adStorageOp(me, keyName, built.ad)]); }}>
        <label>{t('编号', 'Key')}<input value={keyName} onChange={(e) => setKey(e.target.value)} data-testid="ad-key" /></label>
        <label>{t('方向', 'Side')}<select value={side} onChange={(e) => setSide(e.target.value as 'sell' | 'buy')}><option value="sell">{t('出售 USD', 'Sell USD')}</option><option value="buy">{t('收购 USD', 'Buy USD')}</option></select></label>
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
        <label>{t('仲裁人', 'Arbiter')}
          <select value={arbiter} onChange={(e) => { const next = reconcileArbiterChoice(resolved.arbiters, { arbiter: e.target.value, backup }); setArbiter(next.arbiter); setBackup(next.backup); }} data-testid="ad-arbiter" disabled={!resolved.arbiters.length}>
            {!resolved.arbiters.length ? <option value="">{t('还没有可选的仲裁人', 'No arbiter is available')}</option> : null}
            {resolved.arbiters.map((id) => <option key={id} value={id} title={id}>{displayAccountName(id)}</option>)}
          </select>
        </label>
        <label>{t('备用仲裁人', 'Backup arbiter')}
          <select value={backup} onChange={(e) => setBackup(e.target.value)} data-testid="ad-backup">
            <option value="">{t('不设备用仲裁人', 'No backup arbiter')}</option>
            {resolved.arbiters.filter((id) => id !== arbiter).map((id) => <option key={id} value={id} title={id}>{displayAccountName(id)}</option>)}
          </select>
        </label>
        <label>{t('展示保证金账户', 'Deposit account')}<input value={deposit} onChange={(e) => { setDepositTouched(true); setDeposit(e.target.value); }} data-testid="ad-deposit" /></label>
        {deposit ? <p className="muted small"><AccountLabel id={deposit} /></p> : null}
        <label>{t('缴纳记录', 'Deposit reference')}<input value={depositRef} onChange={(e) => { setDepositRefTouched(true); setDepositRef(e.target.value); }} placeholder="1.11.x" data-testid="ad-deposit-ref" /></label>
        {issue ? <p className="hint warn-t">{issue}</p> : null}
        {!resolved.foundation ? <p className="hint warn-t">{t('基金会账户还没配置，暂时不能发布广告。', 'The foundation account is not configured, so ads cannot be published yet.')}</p> : null}
        {!resolved.rules ? <p className="hint warn-t">{t('仲裁规则还没发布，暂时不能发布广告。', 'Arbitration rules are not published yet, so ads cannot be published.')}</p> : null}
        <button type="submit" className="trade-btn buy" disabled={!built.ok} data-testid="save-ad">{ads.some((ad) => ad.key === keyName) ? t('修改广告', 'Update ad') : t('创建广告', 'Create ad')}</button>
        {deposit ? <button type="button" className="ghost" data-testid="delist-all" onClick={() => void onSign([delistAllOp(me, deposit, now), depositRefundProposal(me, deposit, resolved.limits.displayDeposit, now)])}>{t('下架全部并申请 28 天退回', 'Delist all and request the 28-day return')}</button> : null}
      </form>
    </section>
  );
}

function buildAd(input: { me: string; keyName: string; side: 'sell' | 'buy'; price: string; min: string; max: string; total: string; pays: PayMethod[]; arbiter: string; backup: string; deposit: string; depositRef: string; resolved: ResolvedConfig; now: number; ver: number }): { ok: true; ad: AdRecord } | { ok: false; issue: string } {
  if (!/^[\w-]{1,64}$/.test(input.keyName)) return { ok: false, issue: '广告编号无效' };
  if (!input.resolved.foundation) return { ok: false, issue: '基金会账户还没配置' };
  if (!input.resolved.rules) return { ok: false, issue: '仲裁规则还没发布' };
  const minU = usdToUnits(input.min);
  const maxU = usdToUnits(input.max);
  const totalU = usdToUnits(input.total);
  if (!minU || !maxU || !totalU) return { ok: false, issue: '数量格式无效' };
  const fiat = fiatCents(BigInt(maxU), input.price);
  if (fiat == null) return { ok: false, issue: '价格格式无效' };
  if (!input.pays.length) return { ok: false, issue: '至少选择一种付款方式' };
  const ad: AdRecord = {
    p: 'cwp2p', v: 1, t: 'ad', side: input.side, asset: USD_ASSET, fiat: 'CNY', price: input.price,
    min: minU, max: maxU, total: totalU, max_fiat: formatFiat(fiat), pay: input.pays,
    pay_secs: input.resolved.limits.paySecs, accept_secs: input.resolved.limits.acceptSecs, transfer_secs: input.resolved.limits.transferSecs,
    ad_ver: input.ver, arbiters: [{ arbiter: input.arbiter, ...(input.backup ? { backup_arbiter: input.backup } : {}) }],
    arb_secs: input.resolved.limits.arbSecs,     arb_rules_ver: input.resolved.rules?.ver ?? 1,
    arb_rules_hash: `sha256:${input.resolved.rules?.sha256 ?? ''}`,
    display_deposit: input.resolved.limits.displayDeposit, display_deposit_asset: BTS_ASSET,
    deposit_account: input.deposit, deposit_ref: input.depositRef,
    bond: { amount: input.resolved.limits.bond, asset: BTS_ASSET }, foundation: input.resolved.foundation,
    status: 'open', ts: input.now,
  };
  const decoded = decodeRecord(ad, { limits: input.resolved.limits, foundation: input.resolved.foundation, arbiters: input.resolved.arbiters });
  if (!decoded.ok || decoded.record.t !== 'ad') return { ok: false, issue: decoded.ok ? '广告没有通过校验' : decoded.errors[0]?.message ?? '广告没有通过校验' };
  return { ok: true, ad: decoded.record };
}
