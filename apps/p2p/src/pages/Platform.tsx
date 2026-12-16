import React, { useEffect, useMemo, useState } from 'react';
import { p2pConfig, resolveConfig } from '../lib/config';
import { cnyLimit, formatUsdAmount, isDisplayAuthority, merchantCredit, type ChainAuthority } from '../lib/listing';
import { STATUS_LABEL } from '../lib/labels';
import type { OrderState, OrderView } from '../lib/machine';
import { approveProposal } from '../lib/flow';
import { assignEscrowOp, committeeWrap, depositSlashOp, depositSlashProposal, escrowCreateOp } from '../lib/later';
import { platformStillControls, type AuthorityView } from '../lib/flow';
import { loadAccountTransfers, loadEscrowCatalog, loadEscrowProposals, ordersFromSnapshot, type EscrowProposal } from '../lib/orders';
import { loadAccounts, loadSnapshot, type ListedAd } from '../lib/reader';
import { TRX_RE } from '../lib/protocol';
import { useWallet } from '../lib/wallet-ctx';
import { useT } from '../lib/i18n';

const STATES: OrderState[] = ['ordered', 'accepted', 'locked', 'paid', 'negotiating', 'done', 'settled', 'expired', 'nopay', 'nopay_claim', 'nopay_dispute', 'nopay_refund', 'unfunded'];

export function PlatformPage({ id }: { id?: string }) {
  const t = useT();
  const wallet = useWallet();
  const [orders, setOrders] = useState<OrderView[] | null>(null);
  const [ads, setAds] = useState<ListedAd[]>([]);
  const [accounts, setAccounts] = useState<Awaited<ReturnType<typeof loadAccounts>> | null>(null);
  const [platform, setPlatform] = useState<string | null | undefined>(undefined);
  const [registrar, setRegistrar] = useState<string | null>(null);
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
      setRegistrar(resolved.registrar);
      if (!resolved.platform || me !== resolved.platform) { setOrders([]); return; }
      const clock = snap.headTime ?? Math.floor(Date.now() / 1000);
      const rows = await ordersFromSnapshot(snap, { now: clock, platform: resolved.platform, foundation: resolved.foundation, arbiters: resolved.arbiters, ratingPublisher: resolved.ratingPublisher, limits: resolved.limits });
      if (!alive) return;
      setOrders(rows);
      setAds(snap.ads);
      const depositIds = [...new Set([...snap.ads.map((ad) => ad.account), ...snap.ads.map((ad) => ad.ad.deposit_account)])];
      if (snap.node) loadAccounts(snap.node, depositIds).then((found) => { if (alive) setAccounts(found); }).catch(() => {});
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
      {platform && me !== platform && me !== registrar ? <p className="muted" data-testid="platform-locked">{t('平台订单只在平台账户登录后显示。创建和分配托管账户只在登记账户登录后签名。', 'Orders are shown only while the platform account is connected. Creating and assigning escrow accounts is signed only by the registrar.')}</p> : null}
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
          <MerchantDesk ads={ads} orders={orders ?? []} accounts={accounts} now={Math.floor(Date.now() / 1000)} platform={platform} />
          <ComplaintDesk me={me} onSign={async (ops) => { await wallet.sign(ops); }} />
          {registrar ? <PoolStatus registrar={registrar} /> : <p className="muted" data-testid="registrar-missing">{t('登记账户还没配置，托管账户暂不可用。', 'The registrar is not configured, so escrow is unavailable.')}</p>}
        </>
      ) : null}
      {registrar && me === registrar ? <EscrowDesk me={me} onSign={async (ops) => { await wallet.sign(ops); }} /> : null}
    </section>
  );
}

function PoolStatus({ registrar }: { registrar: string }) {
  const t = useT();
  const [rows, setRows] = useState<{ id: string; controlled: boolean }[] | null>(null);
  useEffect(() => {
    const api = p2pConfig.apiUrls[0];
    if (!api) return;
    let alive = true;
    loadEscrowCatalog(registrar, api).then(async (ids) => {
      const accounts = await loadAccounts(api, ids.slice(0, 100)).catch(() => new Map());
      if (!alive) return;
      setRows(ids.map((id) => {
        const account = accounts.get(id);
        const owner = account?.owner as AuthorityView | undefined;
        const active = account?.active as AuthorityView | undefined;
        return { id, controlled: platformStillControls(owner, registrar) && platformStillControls(active, registrar) };
      }));
    }).catch(() => { if (alive) setRows([]); });
    return () => { alive = false; };
  }, [registrar]);
  return (
    <section data-testid="escrow-pool">
      <h2>{t('托管池', 'Escrow pool')}</h2>
      <p className="muted small">{t('只读。池子记在登记账户名下，平台账户不能在这里签名。', 'Read only. The pool is stored on the registrar. The platform account cannot sign it here.')}</p>
      <ul>
        {rows === null ? <li className="muted">{t('正在读取…', 'Reading…')}</li> : null}
        {rows && rows.length === 0 ? <li className="muted">{t('登记账户还没有公布托管账户。', 'The registrar has not published an escrow account.')}</li> : null}
        {rows?.map((row) => <li key={row.id}>{row.id} · {row.controlled ? t('仍由登记账户单独控制', 'Still controlled by the registrar') : t('已分配', 'Assigned')}</li>)}
      </ul>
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
  const [memoKey, setMemoKey] = useState('BTS');
  const [count, setCount] = useState('2');
  const [spare, setSpare] = useState('1');
  const [names, setNames] = useState<string[]>([]);
  return (
    <section data-testid="escrow-desk">
      <h2>{t('托管账户', 'Escrow accounts')}</h2>
      <p className="muted small">{t('登记账户只负责托管账户。自动签名程序上线前，可以由登记账户在钱包里手动签名。页面不保存私钥，也不创建持有密钥的程序。', 'The registrar only handles escrow accounts. Until an automatic signer is available, the registrar can sign in the wallet. This page does not keep keys or create a program that holds keys.')}</p>
      <form className="ad-form" onSubmit={(e) => e.preventDefault()}>
        <label>{t('托管账户', 'Escrow')}<input value={escrow} onChange={(e) => setEscrow(e.target.value)} /></label>
        <label>{t('买家', 'Buyer')}<input value={buyer} onChange={(e) => setBuyer(e.target.value)} /></label>
        <label>{t('卖家', 'Seller')}<input value={seller} onChange={(e) => setSeller(e.target.value)} /></label>
        <label>{t('仲裁人', 'Arbiter')}<input value={arbiter} onChange={(e) => setArbiter(e.target.value)} /></label>
        <label>{t('备用仲裁人', 'Backup')}<input value={backup} onChange={(e) => setBackup(e.target.value)} /></label>
        <button type="submit" className="trade-btn buy" onClick={(e) => { e.preventDefault(); void onSign([assignEscrowOp(escrow, buyer, seller, arbiter, backup || undefined)]); }}>{t('设置最终权限并移除登记账户', 'Set the final authority')}</button>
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
        <p className="muted small">{t('由登记账户在钱包里签名。名字带数字。创建后权限只由登记账户持有，分配给订单时再改成最终多签。', 'The registrar signs in the wallet. Names contain digits. The registrar keeps sole control until an account is assigned to an order.')}</p>
        <label>{t('托管数量', 'Escrow count')}<input value={count} onChange={(e) => setCount(e.target.value)} data-testid="escrow-count" /></label>
        <label>{t('备用数量', 'Spare count')}<input value={spare} onChange={(e) => setSpare(e.target.value)} data-testid="spare-count" /></label>
        <label>{t('备注公钥', 'Memo public key')}<input value={memoKey} onChange={(e) => setMemoKey(e.target.value)} data-testid="escrow-memo" /></label>
        <button type="submit" className="trade-btn buy" data-testid="create-escrow">{t('签名创建', 'Sign and create')}</button>
        <ul>{names.map((name) => <li key={name}>{name}</li>)}</ul>
      </form>
    </section>
  );
}

function ComplaintDesk({ me, onSign }: { me: string; onSign: (ops: [string, Record<string, unknown>][]) => Promise<void> }) {
  const t = useT();
  const [deposit, setDeposit] = useState('1.2.');
  const [merchant, setMerchant] = useState('1.2.');
  const [slashTx, setSlashTx] = useState('');
  const [proposal, setProposal] = useState('');
  return (
    <form className="ad-form" data-testid="slash-form" onSubmit={(e) => { e.preventDefault(); void onSign([depositSlashProposal(me, deposit, me, '50000000', Math.floor(Date.now() / 1000))]); }}>
        <h2>{t('投诉与扣除', 'Complaints')}</h2>
        <p className="muted small">{t('先由平台创建扣除提案。平台和委员会都批准后提案才执行。扣除记录要等转账上链，填那笔交易的 40 位 ID，不能先写空交易号。', 'The platform creates the deduction proposal first. Both the platform and the committee must approve it. The slash record waits for the transfer and uses that 40-character transaction id.')}</p>
        <label>{t('商家', 'Merchant')}<input value={merchant} onChange={(e) => setMerchant(e.target.value)} /></label>
        <label>{t('展示保证金账户', 'Deposit')}<input value={deposit} onChange={(e) => setDeposit(e.target.value)} /></label>
        <button type="submit" className="ghost">{t('创建扣除提案', 'Create deduction proposal')}</button>
        <label>{t('提案', 'Proposal')}<input value={proposal} onChange={(e) => setProposal(e.target.value)} placeholder="1.10.x" data-testid="slash-proposal" /></label>
        <SlashFinder deposit={deposit} onPick={(id, tx) => { setProposal(id); if (tx) setSlashTx(tx); }} />
        <div className="inline-form">
          <button type="button" className="ghost" disabled={!proposal} onClick={() => void onSign([approveProposal(me, proposal)])}>{t('平台批准', 'Platform approves')} {proposal}</button>
          <button type="button" className="ghost" data-testid="committee-wrap" disabled={!proposal} onClick={() => void onSign([committeeWrap(me, proposal, Math.floor(Date.now() / 1000))])}>{t('发起委员会提案', 'Open a committee proposal')}</button>
        </div>
        <p className="muted small">{t('委员会账户不能直接发交易。当前账户再套一层提案，里面替委员会账户批准上面的扣除提案，审核期 3600 秒。其他在任委员用自己的账户批准这层提案，到期后才会执行。这会多一笔提案费用。', 'The committee account cannot send a normal transaction. This account opens another proposal that approves the deduction for the committee, with a 3600 second review. Other sitting members approve that proposal with their own accounts. It costs an extra proposal fee.')}</p>
        <label>{t('转账交易', 'Transfer id')}<input value={slashTx} onChange={(e) => setSlashTx(e.target.value)} data-testid="slash-tx" /></label>
        <button type="button" className="ghost" disabled={!TRX_RE.test(slashTx) || /^0+$/.test(slashTx)} onClick={() => void onSign([depositSlashOp(me, merchant, deposit, '50000000', me, 'complaint', slashTx, Math.floor(Date.now() / 1000))])}>{t('写入扣除记录', 'Write the slash record')}</button>
    </form>
  );
}

function namesFor(prefix: string, count: number): string[] {
  if (!Number.isFinite(count) || count < 1) return [];
  return Array.from({ length: Math.min(20, Math.floor(count)) }, (_, i) => `${prefix}-${String(i + 1).padStart(4, '0')}`);
}

function MerchantDesk({ ads, orders, accounts, now, platform }: { ads: ListedAd[]; orders: readonly OrderView[]; accounts: Awaited<ReturnType<typeof loadAccounts>> | null; now: number; platform: string }) {
  const t = useT();
  const ids = [...new Set(ads.map((ad) => ad.account))];
  const openAds = ads.filter((ad) => ad.ad.status === 'open').length;
  const disputes = orders.filter((order) => order.state === 'nopay_dispute' || order.resolvedReason === 'fraud').length;
  return (
    <section data-testid="platform-merchants">
      <h2>{t('商家', 'Merchants')}</h2>
      <p data-testid="platform-stats">{t('统计', 'Stats')} {ids.length} {t('商家', 'merchants')} · {openAds} {t('在售广告', 'open ads')} · {disputes} {t('公开纠纷', 'disputes')}</p>
      <table className="ads">
        <thead><tr><th>{t('商家', 'Merchant')}</th><th>{t('展示保证金', 'Deposit')}</th><th>{t('30 日', '30 days')}</th><th>{t('纠纷', 'Disputes')}</th></tr></thead>
        <tbody>
          {ids.map((id) => {
            const mine = ads.filter((ad) => ad.account === id);
            const deposit = mine[0]?.ad.deposit_account;
            const account = deposit ? accounts?.get(deposit) : undefined;
            const ok = Boolean(account && isDisplayAuthority(account.owner as ChainAuthority, id, platform) && isDisplayAuthority(account.active as ChainAuthority, id, platform));
            const credit = merchantCredit(orders, id, now);
            const bad = orders.filter((order) => order.parties.merchant === id && (order.state === 'nopay_dispute' || order.resolvedReason === 'fraud')).length;
            return (
              <tr key={id}>
                <td><a href={`#/m/${id}`}>{accounts?.get(id)?.name || id}</a></td>
                <td>{deposit ?? '—'} · {ok ? t('通过', 'Ok') : t('未通过', 'Not verified')}</td>
                <td>{credit.trades} · {credit.rate == null ? '—' : `${(credit.rate * 100).toFixed(0)}%`}</td>
                <td>{bad}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function SlashFinder({ deposit, onPick }: { deposit: string; onPick: (proposal: string, tx: string | null) => void }) {
  const t = useT();
  const [rows, setRows] = useState<EscrowProposal[]>([]);
  useEffect(() => {
    const api = p2pConfig.apiUrls[0];
    if (!api || !/^1\.2\.\d+$/.test(deposit)) { setRows([]); return; }
    let alive = true;
    loadEscrowProposals(api, deposit).then(async (found) => {
      if (!alive) return;
      setRows(found);
      const transfers = await loadAccountTransfers(deposit).catch(() => []);
      const tx = transfers.find((op) => op.op.type === 'transfer' && op.op.from === deposit && op.trxId && !/^0+$/.test(op.trxId))?.trxId ?? null;
      const first = found[0];
      if (first) onPick(first.id, tx);
    }).catch(() => { if (alive) setRows([]); });
    return () => { alive = false; };
  }, [deposit]);
  if (!rows.length) return <p className="muted small">{t('这个保证金账户上还没有待处理提案。', 'This deposit account has no open proposal.')}</p>;
  return (
    <ul data-testid="slash-found">
      {rows.map((row) => (
        <li key={row.id}><button type="button" className="ghost" onClick={() => onPick(row.id, null)}>{row.id}</button> {row.transfers.map((item) => `${item.amount} ${item.asset} → ${item.to}`).join('，')}</li>
      ))}
    </ul>
  );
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
