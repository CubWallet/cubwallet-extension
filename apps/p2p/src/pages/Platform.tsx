import React, { useEffect, useMemo, useState } from 'react';
import { p2pConfig, resolveConfig } from '../lib/config';
import { cnyLimit, formatUsdAmount } from '../lib/listing';
import { STATUS_LABEL } from '../lib/labels';
import type { OrderState, OrderView } from '../lib/machine';
import { approveProposal } from '../lib/flow';
import { assignEscrowOp, committeeApprove, depositSlashOp, depositSlashProposal, escrowCreateOp } from '../lib/later';
import { TRX_RE } from '../lib/protocol';
import { ordersFromSnapshot } from '../lib/orders';
import { useWallet } from '../lib/wallet-ctx';
import { loadSnapshot } from '../lib/reader';
import { useT } from '../lib/i18n';

const STATES: OrderState[] = ['ordered', 'accepted', 'locked', 'paid', 'negotiating', 'done', 'settled', 'expired', 'nopay', 'nopay_claim', 'nopay_dispute', 'nopay_refund', 'unfunded'];

export function PlatformPage({ id }: { id?: string }) {
  const t = useT();
  const wallet = useWallet();
  const [orders, setOrders] = useState<OrderView[] | null>(null);
  const [platform, setPlatform] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [state, setState] = useState<OrderState | ''>('');
  const [fiatMin, setFiatMin] = useState('');
  const [fiatMax, setFiatMax] = useState('');
  const me = wallet.account?.id ?? null;

  useEffect(() => {
    let alive = true;
    loadSnapshot(p2pConfig).then(async (snap) => {
      const resolved = resolveConfig(p2pConfig, snap.published);
      if (!alive) return;
      setPlatform(resolved.platform);
      if (!resolved.platform || me !== resolved.platform) { setOrders([]); return; }
      const clock = snap.headTime ?? Math.floor(Date.now() / 1000);
      const rows = await ordersFromSnapshot(snap, { now: clock, platform: resolved.platform, foundation: resolved.foundation, arbiters: resolved.arbiters, ratingPublisher: resolved.ratingPublisher, limits: resolved.limits });
      if (alive) setOrders(rows);
    }).catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; }
  }, [me]);

  const rows = useMemo(() => filterOrders(orders ?? [], { query, state, fiatMin, fiatMax }), [orders, query, state, fiatMin, fiatMax]);
  const selected = id ? (orders ?? []).find((order) => order.id === id) : undefined;

  return (
    <section className="page" data-testid="platform-page">
      <h1>{t('平台', 'Platform')}</h1>
      {error ? <p className="hint warn-t">{error}</p> : null}
      {platform === undefined && !error ? <p className="muted">{t('正在读取…', 'Reading…')}</p> : null}
      {platform === null ? <div className="banner warn" data-testid="platform-unset">{t('平台账户还没配置，暂时不能打开管理内容。', 'The platform account is not configured, so the admin view stays closed.')}</div> : null}
      {platform && me !== platform ? <p className="muted" data-testid="platform-locked">{t('只有平台账户登录后才显示订单。当前页面只读，不签名。', 'Orders are shown only while the platform account is connected. This page is read-only.')}</p> : null}
      {platform && me === platform ? (
        <>
          <div className="filter-row">
            <label className="field"><span className="sr">{t('搜索', 'Search')}</span><input value={query} placeholder={t('订单号或账户', 'Order or account')} onChange={(e) => setQuery(e.target.value)} data-testid="platform-query" /></label>
            <label className="field"><span className="sr">{t('状态', 'Status')}</span>
              <select value={state} onChange={(e) => setState(e.target.value as OrderState | '')} data-testid="platform-state">
                <option value="">{t('全部状态', 'All statuses')}</option>
                {STATES.map((item) => <option key={item} value={item}>{t(STATUS_LABEL[item][0], STATUS_LABEL[item][1])}</option>)}
              </select>
            </label>
            <label className="field"><input value={fiatMin} placeholder={t('最低 CNY', 'Min CNY')} onChange={(e) => setFiatMin(e.target.value)} /></label>
            <label className="field"><input value={fiatMax} placeholder={t('最高 CNY', 'Max CNY')} onChange={(e) => setFiatMax(e.target.value)} /></label>
          </div>
          {selected ? <PlatformDetail order={selected} /> : null}
          <table className="ads" data-testid="platform-orders">
            <thead>
              <tr>
                <th>{t('订单', 'Order')}</th>
                <th>{t('方向', 'Side')}</th>
                <th>{t('买家', 'Buyer')}</th>
                <th>{t('商家', 'Merchant')}</th>
                <th>{t('仲裁人', 'Arbiter')}</th>
                <th>{t('数量', 'Amount')}</th>
                <th>{t('价格', 'Price')}</th>
                <th>{t('金额', 'Fiat')}</th>
                <th>{t('状态', 'Status')}</th>
              </tr>
            </thead>
            <tbody>
              {orders === null ? <tr><td colSpan={9} className="muted">{t('正在读取订单…', 'Reading orders…')}</td></tr> : null}
              {orders && rows.length === 0 ? <tr><td colSpan={9} className="muted">{t('没有订单。', 'No orders.')}</td></tr> : null}
              {rows.map((order) => (
                <tr key={order.id}>
                  <td><a href={`#/platform/${order.id}`}>{order.id.slice(0, 10)}…</a></td>
                  <td>{order.parties.side === 'sell' ? t('出售', 'Sell') : t('收购', 'Buy')}</td>
                  <td>{order.parties.fiatPayer}</td>
                  <td>{order.parties.merchant}</td>
                  <td>{order.order.arbiter}</td>
                  <td>{formatUsdAmount(order.order.amount.amount)} USD</td>
                  <td>￥ {order.order.price}</td>
                  <td>{cnyLimit(order.order.amount.amount, order.order.price) ?? order.order.fiat_amount} CNY</td>
                  <td>{t(STATUS_LABEL[order.state][0], STATUS_LABEL[order.state][1])}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>{t('商家', 'Merchants')}</h2>
          <ul data-testid="platform-merchants">
            {[...new Set((orders ?? []).map((order) => order.parties.merchant))].map((merchant) => (
              <li key={merchant}><a href={`#/m/${merchant}`}>{merchant}</a></li>
            ))}
          </ul>
          <EscrowDesk me={me} onSign={async (ops) => { await wallet.sign(ops); }} />
        </>
      ) : null}
    </section>
  );
}

export function EscrowDesk({ me, onSign }: { me: string; onSign: (ops: [string, Record<string, unknown>][]) => Promise<void> }) {
  const t = useT();
  const [escrow, setEscrow] = useState('1.2.');
  const [buyer, setBuyer] = useState('1.2.');
  const [seller, setSeller] = useState('1.2.');
  const [arbiter, setArbiter] = useState('1.2.');
  const [backup, setBackup] = useState('');
  const [deposit, setDeposit] = useState('1.2.');
  const [merchant, setMerchant] = useState('1.2.');
  const [slashTx, setSlashTx] = useState('');
  const [proposal, setProposal] = useState('');
  const [memoKey, setMemoKey] = useState('BTS');
  const [count, setCount] = useState('2');
  const [spare, setSpare] = useState('1');
  const [names, setNames] = useState<string[]>([]);
  return (
    <section data-testid="escrow-desk">
      <h2>{t('托管账户', 'Escrow accounts')}</h2>
      <p className="muted small">{t('由平台账户在钱包里签名。这里不自动签名，也不创建持有密钥的程序。批量读取账户时按 100 个一组。', 'The platform account signs in the wallet. This page does not sign by itself. Account reads are batched in groups of 100.')}</p>
      <form className="ad-form" onSubmit={(e) => e.preventDefault()}>
        <label>{t('托管账户', 'Escrow')}<input value={escrow} onChange={(e) => setEscrow(e.target.value)} /></label>
        <label>{t('买家', 'Buyer')}<input value={buyer} onChange={(e) => setBuyer(e.target.value)} /></label>
        <label>{t('卖家', 'Seller')}<input value={seller} onChange={(e) => setSeller(e.target.value)} /></label>
        <label>{t('仲裁人', 'Arbiter')}<input value={arbiter} onChange={(e) => setArbiter(e.target.value)} /></label>
        <label>{t('备用仲裁人', 'Backup')}<input value={backup} onChange={(e) => setBackup(e.target.value)} /></label>
        <button type="submit" className="trade-btn buy" onClick={(e) => { e.preventDefault(); void onSign([assignEscrowOp(escrow, buyer, seller, arbiter, backup || undefined)]); }}>{t('设置最终权限并移除平台', 'Set the final authority')}</button>
      </form>
      <form className="ad-form" data-testid="escrow-create" onSubmit={(e) => {
        e.preventDefault();
        const made = namesFor('cwp2p-esc', Number(count));
        const extra = namesFor('cwp2p-bak', Number(spare));
        const all = [...made, ...extra];
        setNames(all);
        void onSign(all.map((name) => escrowCreateOp(me, name, memoKey)));
      }}>
        <h2>{t('批量创建', 'Batch create')}</h2>
        <p className="muted small">{t('由平台账户签名。登记人是平台自己。协议要求的关联账户和百分比都设成平台自己和 0。名字带数字。创建后权限仍由平台持有，分配时再改成最终多签。', 'The platform account signs. The registrar is the platform account. The protocol account and percent fields are the platform itself and 0. Names contain digits. The platform keeps control until assignment.')}</p>
        <label>{t('托管数量', 'Escrow count')}<input value={count} onChange={(e) => setCount(e.target.value)} data-testid="escrow-count" /></label>
        <label>{t('备用数量', 'Spare count')}<input value={spare} onChange={(e) => setSpare(e.target.value)} data-testid="spare-count" /></label>
        <label>{t('备注公钥', 'Memo public key')}<input value={memoKey} onChange={(e) => setMemoKey(e.target.value)} data-testid="escrow-memo" /></label>
        <button type="submit" className="trade-btn buy" data-testid="create-escrow">{t('签名创建', 'Sign and create')}</button>
        <ul>{names.map((name) => <li key={name}>{name}</li>)}</ul>
      </form>
      <form className="ad-form" data-testid="slash-form" onSubmit={(e) => { e.preventDefault(); void onSign([depositSlashProposal(me, deposit, me, '50000000', Math.floor(Date.now() / 1000))]); }}>
        <h2>{t('投诉与扣除', 'Complaints')}</h2>
        <p className="muted small">{t('先由平台创建扣除提案。平台和委员会都批准后提案才执行。扣除记录要等转账上链，填那笔交易的 40 位 ID，不能先写空交易号。', 'The platform creates the deduction proposal first. Both the platform and the committee must approve it. The slash record waits for the transfer and uses that 40-character transaction id.')}</p>
        <label>{t('商家', 'Merchant')}<input value={merchant} onChange={(e) => setMerchant(e.target.value)} /></label>
        <label>{t('展示保证金账户', 'Deposit')}<input value={deposit} onChange={(e) => setDeposit(e.target.value)} /></label>
        <button type="submit" className="ghost">{t('创建扣除提案', 'Create deduction proposal')}</button>
        <label>{t('提案', 'Proposal')}<input value={proposal} onChange={(e) => setProposal(e.target.value)} placeholder="1.10.x" data-testid="slash-proposal" /></label>
        <div className="inline-form">
          <button type="button" className="ghost" onClick={() => { if (/^1\.10\.\d+$/.test(proposal)) void onSign([approveProposal(me, proposal)]); }}>{t('平台批准', 'Platform approves')}</button>
          <button type="button" className="ghost" onClick={() => { if (/^1\.10\.\d+$/.test(proposal)) void onSign([committeeApprove(proposal)]); }}>{t('委员会批准', 'Committee approves')}</button>
        </div>
        <label>{t('转账交易', 'Transfer id')}<input value={slashTx} onChange={(e) => setSlashTx(e.target.value)} data-testid="slash-tx" /></label>
        <button type="button" className="ghost" disabled={!TRX_RE.test(slashTx)} onClick={() => void onSign([depositSlashOp(me, merchant, deposit, '50000000', me, 'complaint', slashTx, Math.floor(Date.now() / 1000))])}>{t('写入扣除记录', 'Write the slash record')}</button>
      </form>
    </section>
  );
}

function namesFor(prefix: string, count: number): string[] {
  if (!Number.isFinite(count) || count < 1) return [];
  return Array.from({ length: Math.min(20, Math.floor(count)) }, (_, i) => `${prefix}-${String(i + 1).padStart(4, '0')}`);
}

function PlatformDetail({ order }: { order: OrderView }) {
  const t = useT();
  return (
    <div className="detail" data-testid="platform-detail">
      <h2>{t('订单详情', 'Order')}</h2>
      <p className="muted">{order.id}</p>
      <div className="confirm-grid">
        <span>{t('状态', 'Status')}</span><b>{t(STATUS_LABEL[order.state][0], STATUS_LABEL[order.state][1])}</b>
        <span>{t('托管账户', 'Escrow')}</span><b>{order.order.escrow}</b>
        <span>{t('买家', 'Buyer')}</span><b>{order.parties.fiatPayer}</b>
        <span>{t('卖币方', 'Coin seller')}</span><b>{order.parties.coinSeller}</b>
        <span>{t('商家', 'Merchant')}</span><b>{order.parties.merchant}</b>
        <span>{t('备用仲裁人', 'Backup')}</span><b>{order.order.backup_arbiter ?? '—'}</b>
        <span>{t('付款方式', 'Payment')}</span><b>{order.order.pay_method}</b>
        <span>{t('保证金', 'Bond')}</span><b>{order.order.bond}</b>
      </div>
      <p><a href="#/platform">{t('返回列表', 'Back to the list')}</a></p>
    </div>
  );
}

function filterOrders(orders: readonly OrderView[], filter: { query: string; state: OrderState | ''; fiatMin: string; fiatMax: string }): OrderView[] {
  const q = filter.query.trim().toLowerCase();
  const min = fiatBound(filter.fiatMin);
  const max = fiatBound(filter.fiatMax);
  return orders.filter((order) => {
    if (filter.state && order.state !== filter.state) return false;
    if (q) {
      const hay = [order.id, order.parties.user, order.parties.merchant, order.parties.fiatPayer, order.order.arbiter, order.order.backup_arbiter ?? ''].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    const cents = Number(order.order.fiat_amount);
    if (min != null && cents < min) return false;
    if (max != null && cents > max) return false;
    return true;
  });
}

function fiatBound(text: string): number | null {
  const value = text.trim();
  if (!value) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
