import React, { useEffect, useMemo, useState } from 'react';
import { p2pConfig, resolveConfig, type PublishedConfig } from '../lib/config';
import { cnyLimit, formatUsdAmount, isDisplayAuthority, merchantCredit, type ChainAuthority } from '../lib/listing';
import { STATUS_LABEL } from '../lib/labels';
import type { OrderState, OrderView } from '../lib/machine';
import { approveProposal } from '../lib/flow';
import { arbiterListPublishOp, assignEscrowTx, committeeWrap, depositSlashOp, depositSlashProposal, escrowCreateOp, escrowDeskCanSign, paramsForPublish, paramsPublishOp, poolAccountIds, poolRemoveOp, poolWriteOp, PUBLISH_KEY, refundUnassignedOps, rulesPublishOp } from '../lib/later';
import { platformStillControls, type AuthorityView } from '../lib/flow';
import { archiveLedger, archiveSignShort, loadAccountTransfers, loadEscrowCatalog, loadEscrowProposals, loadOperationFee, lookupAccountNames, ordersForDesk, ordersFromSnapshot, refundsForHeld, type ArchiveRow, type ArchiveShort, type EscrowProposal } from '../lib/orders';
import { useReloadClock } from '../lib/refresh';
import { limitsFromParams, sha256Hex, type Limits } from '../lib/protocol';
import { loadAccounts, loadSnapshot, type ListedAd } from '../lib/reader';
import { TRX_RE } from '../lib/protocol';
import { useWallet } from '../lib/wallet-ctx';
import { useT } from '../lib/i18n';
import { displayAccountName } from '../lib/account-names';
import { useResolveAccountNames } from '../lib/account-names-ctx';
import { AccountLabel } from '../components/AccountLabel';

const STATES: OrderState[] = ['ordered', 'accepted', 'locked', 'paid', 'negotiating', 'done', 'settled', 'ruled', 'expired', 'nopay', 'nopay_claim', 'nopay_dispute', 'nopay_refund', 'unfunded'];

export function PlatformPage({ id }: { id?: string }) {
  const t = useT();
  const wallet = useWallet();
  const [orders, setOrders] = useState<OrderView[] | null>(null);
  const [ads, setAds] = useState<ListedAd[]>([]);
  const [accounts, setAccounts] = useState<Awaited<ReturnType<typeof loadAccounts>> | null>(null);
  const [platform, setPlatform] = useState<string | null | undefined>(undefined);
  const [registrar, setRegistrar] = useState<string | null>(null);
  const [archive, setArchive] = useState<string | null>(null);
  const [archiveConflict, setArchiveConflict] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [state, setState] = useState<OrderState | ''>('');
  const [fiatMin, setFiatMin] = useState('');
  const [fiatMax, setFiatMax] = useState('');
  const me = wallet.account?.id ?? null;
  const [tick, bump] = useReloadClock();
  const [published, setPublished] = useState<PublishedConfig | null>(null);
  const [limits, setLimits] = useState<Limits>(limitsFromParams(null));

  useEffect(() => {
    let alive = true;
    loadSnapshot(p2pConfig).then(async (snap) => {
      const resolved = resolveConfig(p2pConfig, snap.published);
      if (!alive) return;
      setPlatform(resolved.platform);
      setRegistrar(resolved.registrar);
      setArchive(resolved.archive);
      setArchiveConflict(resolved.archiveConflict);
      setPublished(snap.published);
      setLimits(resolved.limits);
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
  }, [me, tick]);

  const nameTick = useResolveAccountNames([
    ...(orders ?? []).flatMap((order) => [order.parties.user, order.parties.merchant, order.parties.fiatPayer, order.parties.coinSeller, order.order.arbiter, order.order.backup_arbiter, order.order.escrow]),
    ...ads.flatMap((ad) => [ad.account, ad.ad.deposit_account]),
    platform, registrar, archive, me,
  ]);
  const rows = useMemo(() => filterOrders(orders ?? [], { query, state, fiatMin, fiatMax }), [orders, query, state, fiatMin, fiatMax, nameTick]);
  const selected = id ? (orders ?? []).find((order) => order.id === id) : undefined;

  return (
    <section className="page" data-testid="platform-page">
      <h1>{t('平台', 'Platform')}</h1>
      {error ? <p className="hint warn-t">{error}</p> : null}
      {platform === undefined && !error ? <p className="muted">{t('正在读取…', 'Reading…')}</p> : null}
      {archiveConflict ? <p className="hint warn-t" data-testid="archive-conflict">{t('代码里的存档账户和已发布的不一致，结束提案先不要构造。', 'The configured archive account does not match the published one, so ending proposals stay unbuilt.')}</p> : null}
      {me && archive && me === archive ? <ArchiveDesk me={me} registrar={registrar} onSign={async (ops) => { await wallet.sign(ops); bump(); }} /> : null}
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
                  <td><AccountLabel id={order.parties.fiatPayer} /></td>
                  <td><AccountLabel id={order.parties.merchant} href={`#/m/${order.parties.merchant}`} /></td>
                  <td><AccountLabel id={order.order.arbiter} /></td>
                  <td>{formatUsdAmount(order.order.amount.amount)} USD</td>
                  <td>￥ {order.order.price}</td>
                  <td>{cnyLimit(order.order.amount.amount, order.order.price) ?? order.order.fiat_amount} CNY</td>
                  <td>{t(STATUS_LABEL[order.state][0], STATUS_LABEL[order.state][1])}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <MerchantDesk ads={ads} orders={orders ?? []} accounts={accounts} now={Math.floor(Date.now() / 1000)} platform={platform} />
          <ComplaintDesk me={me} onSign={async (ops) => { await wallet.sign(ops); bump(); }} />
          <PublishDesk me={me} published={published} limits={limits} onSign={async (ops) => { await wallet.sign(ops); bump(); }} />
          {registrar ? <PoolStatus registrar={registrar} /> : <p className="muted" data-testid="registrar-missing">{t('登记账户还没配置，托管账户暂不可用。', 'The registrar is not configured, so escrow is unavailable.')}</p>}
        </>
      ) : null}
      {escrowDeskCanSign(me, registrar) ? <EscrowDesk me={me!} reserve={limits.escrowReserve} onSign={async (ops) => { await wallet.sign(ops); bump(); }} /> : null}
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
  useResolveAccountNames((rows ?? []).map((row) => row.id));
  return (
    <section data-testid="escrow-pool">
      <h2>{t('托管池', 'Escrow pool')}</h2>
      <p className="muted small">{t('只读。每个托管账户一条，记在登记账户名下：键是账户号，值是这个账户号的 JSON 字符串。创建后还要由登记账户写入，平台账户不能在这里签名。', 'Read only. Each escrow account is one entry on the registrar: the key is the account id, and the value is that id as a JSON string. Creating an account does not publish it. The platform account cannot sign here.')}</p>
      <ul>
        {rows === null ? <li className="muted">{t('正在读取…', 'Reading…')}</li> : null}
        {rows && rows.length === 0 ? <li className="muted">{t('登记账户还没有公布托管账户。', 'The registrar has not published an escrow account.')}</li> : null}
        {rows?.map((row) => <li key={row.id}><AccountLabel id={row.id} /> · {row.controlled ? t('仍由登记账户单独控制', 'Still controlled by the registrar') : t('已分配', 'Assigned')}</li>)}
      </ul>
    </section>
  );
}

export function EscrowDesk({ me, reserve, onSign }: { me: string; reserve: string; onSign: (ops: [string, Record<string, unknown>][]) => Promise<void> }) {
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
  const [poolText, setPoolText] = useState('');
  const [blocked, setBlocked] = useState<string[]>([]);
  const [note, setNote] = useState<string | null>(null);
  useResolveAccountNames(blocked);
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
        <button type="submit" className="trade-btn buy" onClick={(e) => { e.preventDefault(); void assignNow(me, escrow, buyer, seller, arbiter, backup, reserve, onSign, setNote, t); }}>{t('设置最终权限并从托管池移除', 'Set the final authority and remove it from the pool')}</button>
      </form>
      <form className="ad-form" data-testid="escrow-create" onSubmit={(e) => { e.preventDefault(); void createEscrows(me, count, spare, memoKey, onSign, setNames, setPoolText, setNote, t); }}>
        <h2>{t('批量创建', 'Batch create')}</h2>
        <p className="muted small">{t('由登记账户在钱包里签名。名字带数字。创建后权限只由登记账户持有。签名后按名字查询账户号，填进下面的托管池。还没写入托管池之前，下单找不到这些账户。', 'The registrar signs in the wallet. Names contain digits. The registrar keeps sole control. After signing, account ids are looked up by name and filled in below. Orders cannot see them until they are written into the pool.')}</p>
        <label>{t('托管数量', 'Escrow count')}<input value={count} onChange={(e) => setCount(e.target.value)} data-testid="escrow-count" /></label>
        <label>{t('备用数量', 'Spare count')}<input value={spare} onChange={(e) => setSpare(e.target.value)} data-testid="spare-count" /></label>
        <label>{t('备注公钥', 'Memo public key')}<input value={memoKey} onChange={(e) => setMemoKey(e.target.value)} data-testid="escrow-memo" /></label>
        <button type="submit" className="trade-btn buy" data-testid="create-escrow">{t('签名创建', 'Sign and create')}</button>
        <ul>{names.map((name) => <li key={name}>{name}</li>)}</ul>
      </form>
      <form className="ad-form" data-testid="pool-form" onSubmit={(e) => e.preventDefault()}>
        <h2>{t('托管池', 'Escrow pool')}</h2>
        <p className="muted small">{t('每行一个账户号。写入前会核对 owner 和 active 都只由登记账户单独控制。不满足的不会写入。', 'One account id per line. Before writing, owner and active must both be controlled by the registrar alone. Accounts that fail are not written.')}</p>
        <label>{t('账户号', 'Account ids')}<textarea value={poolText} onChange={(e) => setPoolText(e.target.value)} data-testid="pool-ids" /></label>
        {blocked.length ? <p className="hint warn-t" data-testid="pool-blocked">{t('这些账户不是由登记账户单独控制，没有写入：', 'These accounts are not controlled by the registrar alone, so nothing was written:')} {blocked.map((id) => displayAccountName(id)).join(' ')}</p> : null}
        {note ? <p className="hint" data-testid="pool-note">{note}</p> : null}
        <div className="inline-form">
          <button type="button" className="trade-btn buy" data-testid="pool-write" onClick={() => void writePool(me, poolText, false, onSign, setBlocked, setNote, t)}>{t('写入托管池', 'Write to the pool')}</button>
          <button type="button" className="ghost" data-testid="pool-remove" onClick={() => void writePool(me, poolText, true, onSign, setBlocked, setNote, t)}>{t('从托管池移除', 'Remove from the pool')}</button>
        </div>
      </form>
      <Stranded me={me} onSign={onSign} />
    </section>
  );
}

async function assignNow(me: string, escrow: string, buyer: string, seller: string, arbiter: string, backup: string, reserve: string, onSign: (ops: [string, Record<string, unknown>][]) => Promise<void>, setNote: (note: string | null) => void, t: (zh: string, en: string) => string) {
  setNote(null);
  const api = p2pConfig.apiUrls[0];
  const fee = api ? await loadOperationFee(api, 6).catch(() => null) : null;
  if (!fee) { setNote(t('读不到账户更新的链上费用，不能分配。', 'The account update cost could not be read, so nothing was assigned.')); return; }
  try {
    await onSign(assignEscrowTx({ registrar: me, escrow, buyer, seller, arbiter, backup: backup || undefined, accountUpdateFee: fee, reserve }));
  } catch (e) { setNote((e as Error).message); }
}

function ArchiveDesk({ me, registrar, onSign }: { me: string; registrar: string | null; onSign: (ops: [string, Record<string, unknown>][]) => Promise<void> }) {
  const t = useT();
  const [rows, setRows] = useState<{ escrow: string; back: ArchiveRow[]; short: ArchiveShort[] }[]>([]);
  const [note, setNote] = useState<string | null>(null);
  useResolveAccountNames(rows.flatMap((row) => [row.escrow, ...row.back.map((item) => item.to), ...row.short.map((item) => item.to)]));
  return (
    <section data-testid="archive-desk">
      <h2>{t('待处理的余额', 'Balances to clear')}</h2>
      <p className="muted small">{t('已经结束、权限在存档账户上的托管账户。第三方净额退给原转出人。登记账户留下的 BTS 转给存档账户，不退给登记账户。', 'Finished escrow accounts now controlled by the archive account. Third-party net amounts go back to the sender. BTS left by the registrar is sent to the archive account, not back to the registrar.')}</p>
      <button type="button" className="ghost" data-testid="archive-load" onClick={() => void loadArchiveRefunds(me, registrar, setRows, setNote, t)}>{t('读取', 'Load')}</button>
      {note ? <p className="hint">{note}</p> : null}
      <ul>
        {rows.map((row) => (
          <li key={row.escrow}>
            <AccountLabel id={row.escrow} /> {row.back.map((item) => `${item.kind === 'reserve' ? t('剩余储备', 'Reserve left') : t('退回', 'Return')} ${item.amount} ${item.asset} → ${displayAccountName(item.to)}`).join('，')}
            {row.short.map((item) => <span key={`${item.to}-${item.asset}`} className="hint warn-t"> {t('余额不足，无法退回', 'Not enough balance to return')} {item.amount} {item.asset} → {displayAccountName(item.to)}</span>)}
            {row.back.length ? <button type="button" className="ghost" onClick={() => void refundStranded(me, row.escrow, row.back.map((item) => ({ from: item.to, amount: item.amount, asset: item.asset })), onSign, setNote, t)}>{t('签名处理', 'Sign')}</button> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

async function loadArchiveRefunds(me: string, registrar: string | null, setRows: (rows: { escrow: string; back: ArchiveRow[]; short: ArchiveShort[] }[]) => void, setNote: (note: string | null) => void, t: (zh: string, en: string) => string) {
  const api = p2pConfig.apiUrls[0];
  if (!api) return;
  try {
    const snap = await loadSnapshot(p2pConfig);
    const clock = snap.headTime ?? Math.floor(Date.now() / 1000);
    const resolved = resolveConfig(p2pConfig, snap.published);
    const desk = await ordersForDesk(snap, { now: clock, platform: resolved.platform, foundation: resolved.foundation, arbiters: resolved.arbiters, ratingPublisher: resolved.ratingPublisher, limits: resolved.limits, archive: me }, me);
    if (desk.failed) {
      setRows([]);
      setNote(t('订单读取失败，稍后再试。这次没有生成退回。', 'Orders could not be read. Try again. Nothing was listed for return.'));
      return;
    }
    const orders = desk.orders;
    const gapped = new Set(orders.filter((order) => order.transferGap).map((order) => order.order.escrow));
    const escrows = [...new Set(orders.filter((order) => order.terminal && !order.transferGap).map((order) => order.order.escrow))];
    const accounts = await loadAccounts(api, [...escrows, ...gapped]);
    const fee = await loadOperationFee(api, 0);
    if (!fee) throw new Error('fee');
    const heldBy = (id: string) => platformStillControls(accounts.get(id)?.owner as AuthorityView | undefined, me) && platformStillControls(accounts.get(id)?.active as AuthorityView | undefined, me);
    const found = [];
    let missed = [...gapped].some(heldBy);
    for (const escrow of escrows.filter(heldBy)) {
      let ops;
      try { ops = await loadAccountTransfers(escrow); } catch { missed = true; continue; }
      const account = accounts.get(escrow);
      const balance = account?.balances.find((row) => row.asset_id === '1.3.0')?.amount ?? null;
      const back = archiveLedger({
        ops, escrow, registrar, archive: me, balance, transferFee: fee, orders,
        balances: account?.balances.map((row) => ({ asset: row.asset_id, amount: row.amount })),
      });
      if (!back.ok) { missed = true; continue; }
      if (back.rows.length || back.short.length) found.push({ escrow, back: back.rows, short: back.short });
    }
    setRows(found);
    if (missed) setNote(t('有的托管账户余额或转账历史没读全，这些账户没有列出。其余账户仍按读到的余额处理。', 'Balance or transfer history could not be read for some escrow accounts, so those were not listed. The others still use the balances that were read.'));
    else if (!found.length) setNote(t('没有待退回的转入。', 'Nothing is waiting to be returned.'));
    else setNote(null);
  } catch {
    setRows([]);
    setNote(t('订单读取失败，稍后再试。这次没有生成退回。', 'Orders could not be read. Try again. Nothing was listed for return.'));
  }
}

function Stranded({ me, onSign }: { me: string; onSign: (ops: [string, Record<string, unknown>][]) => Promise<void> }) {
  const t = useT();
  const [rows, setRows] = useState<{ escrow: string; back: { from: string; asset: string; amount: string }[] }[]>([]);
  const [note, setNote] = useState<string | null>(null);
  useResolveAccountNames(rows.flatMap((row) => [row.escrow, ...row.back.map((item) => item.from)]));
  return (
    <section data-testid="stranded-refund">
      <h2>{t('退回未分配的保证金', 'Return unassigned bonds')}</h2>
      <p className="muted small">{t('仍由登记账户单独控制、并且有人转过币的账户。有未结束订单时，只退不属于这笔订单的转入，例如后到的订单被占用时的保证金。没有未结束订单时，按净额全部退回。', 'Accounts still controlled by the registrar that received a transfer. While an order is open, only amounts that do not belong to it are returned, such as a bond from a later order that lost the account. With no open order, the whole net amount is returned.')}</p>
      <button type="button" className="ghost" onClick={() => void loadStranded(me, setRows, setNote, t)}>{t('读取', 'Load')}</button>
      {note ? <p className="hint">{note}</p> : null}
      <ul>
        {rows.map((row) => (
          <li key={row.escrow}>
            <AccountLabel id={row.escrow} /> {row.back.map((item) => `${item.amount} ${item.asset} → ${displayAccountName(item.from)}`).join('，')}
            <button type="button" className="ghost" onClick={() => void refundStranded(me, row.escrow, row.back, onSign, setNote, t)}>{t('退回', 'Return')}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function loadStranded(me: string, setRows: (rows: { escrow: string; back: { from: string; asset: string; amount: string }[] }[]) => void, setNote: (note: string | null) => void, t: (zh: string, en: string) => string) {
  const api = p2pConfig.apiUrls[0];
  if (!api) return;
  const ids = await loadEscrowCatalog(me, api).catch(() => []);
  const accounts = await loadAccounts(api, ids).catch(() => new Map());
  const held = ids.filter((id) => platformStillControls(accounts.get(id)?.owner as AuthorityView | undefined, me) && platformStillControls(accounts.get(id)?.active as AuthorityView | undefined, me));
  let openOrders: Awaited<ReturnType<typeof ordersFromSnapshot>> | null = null;
  try {
    const snap = await loadSnapshot(p2pConfig);
    const clock = snap.headTime ?? Math.floor(Date.now() / 1000);
    const resolved = resolveConfig(p2pConfig, snap.published);
    const desk = await ordersForDesk(snap, { now: clock, platform: resolved.platform, foundation: resolved.foundation, arbiters: resolved.arbiters, ratingPublisher: resolved.ratingPublisher, limits: resolved.limits }, me);
    if (desk.failed) {
      setRows([]);
      setNote(t('订单读取失败，稍后再试。这次没有生成退回。', 'Orders could not be read. Try again. Nothing was listed for return.'));
      return;
    }
    openOrders = desk.orders;
  } catch {
    setRows([]);
    setNote(t('订单读取失败，稍后再试。这次没有生成退回。', 'Orders could not be read. Try again. Nothing was listed for return.'));
    return;
  }
  const found = [];
  let missed = false;
  for (let index = 0; index < held.length; index += 10) {
    const chunk = held.slice(index, index + 10);
    const part = await Promise.all(chunk.map(async (escrow) => {
      let ops;
      try { ops = await loadAccountTransfers(escrow); } catch { missed = true; return null; }
      const back = refundsForHeld(openOrders, ops, escrow, me);
      if (!back.ok) return null;
      return back.rows.length ? { escrow, back: back.rows } : null;
    }));
    for (const row of part) if (row) found.push(row);
  }
  setRows(found);
  if (missed) setNote(t('有的托管账户转账历史没读全，这些账户没有列出。', 'Transfer history could not be read for some escrow accounts, so those were not listed.'));
  else if (!found.length) setNote(t('没有待退回的未分配账户。', 'No unassigned account is waiting for a return.'));
}

async function refundStranded(me: string, escrow: string, back: { from: string; asset: string; amount: string }[], onSign: (ops: [string, Record<string, unknown>][]) => Promise<void>, setNote: (note: string | null) => void, t: (zh: string, en: string) => string) {
  const api = p2pConfig.apiUrls[0];
  const fee = api ? await loadOperationFee(api, 0).catch(() => null) : null;
  if (!fee) { setNote(t('读不到转账的链上费用，不能退回。', 'The transfer cost could not be read, so nothing was returned.')); return; }
  const accounts = api ? await loadAccounts(api, [escrow]).catch(() => null) : null;
  const covered = archiveSignShort(back.map((row) => ({ amount: row.amount, asset: row.asset })), accounts?.get(escrow)?.balances ?? null);
  if (covered === 'unknown') { setNote(t('读不到托管账户余额，没有提交。', 'The escrow balance could not be read, so nothing was submitted.')); return; }
  if (covered === 'short') { setNote(t('余额已经变化，不够完成这些转出，没有提交。', 'The balance has changed and is no longer enough for these transfers. Nothing was submitted.')); return; }
  try { await onSign(refundUnassignedOps(me, escrow, back.map((row) => ({ to: row.from, amount: row.amount, asset: row.asset })), fee)); }
  catch (e) { setNote((e as Error).message); }
}

function PublishDesk({ me, published, limits, onSign }: { me: string; published: PublishedConfig | null; limits: Limits; onSign: (ops: [string, Record<string, unknown>][]) => Promise<void> }) {
  const t = useT();
  const current = published?.params.filter((row) => row.payer === me).at(-1)?.record;
  const arbiters = published?.arbiters.filter((row) => row.payer === me).at(-1)?.ids ?? [];
  const rules = published?.rules.filter((row) => row.payer === me).at(-1)?.record;
  const [reserve, setReserve] = useState(current?.escrow_reserve ?? limits.escrowReserve);
  const [registrar, setRegistrar] = useState(current?.registrar ?? '');
  const [rating, setRating] = useState(current?.rating_publisher ?? '');
  const [foundation, setFoundation] = useState(current?.foundation ?? '');
  const [platformId, setPlatformId] = useState(current?.platform ?? me);
  const [clearRegistrar, setClearRegistrar] = useState(false);
  const [clearRating, setClearRating] = useState(false);
  const [archiveId, setArchiveId] = useState(current?.archive ?? '');
  const [clearArchive, setClearArchive] = useState(false);
  const [arbiterText, setArbiterText] = useState(arbiters.join('\n'));
  const [ruleText, setRuleText] = useState(rules?.text ?? '');
  const [preview, setPreview] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const paramsRecord = () => paramsForPublish(current ?? null, { foundation, platform: platformId, registrar, rating, archive: archiveId, reserve, now: Math.floor(Date.now() / 1000), signer: me, clearRegistrar, clearRating, clearArchive });
  return (
    <section data-testid="publish-desk">
      <h2>{t('发布', 'Publish')}</h2>
      <p className="muted small">{t('只由平台账户签名。发布前可以预览。签名后页面会重新读取。', 'Only the platform account signs. Preview before publishing. The page reads the chain again after signing.')}</p>
      <form className="ad-form" onSubmit={(e) => e.preventDefault()}>
        <label>{t('基金会账户', 'Foundation')}<input value={foundation} onChange={(e) => setFoundation(e.target.value)} data-testid="publish-foundation" /></label>
        <label>{t('平台账户', 'Platform')}<input value={platformId} onChange={(e) => setPlatformId(e.target.value)} data-testid="publish-platform" /></label>
        <label>{t('登记账户', 'Registrar')}<input value={registrar} onChange={(e) => setRegistrar(e.target.value)} data-testid="publish-registrar" /></label>
        <label><input type="checkbox" checked={clearRegistrar} onChange={(e) => setClearRegistrar(e.target.checked)} />{t('清除已发布的登记账户', 'Clear the published registrar')}</label>
        <label>{t('评级发布账户', 'Rating publisher')}<input value={rating} onChange={(e) => setRating(e.target.value)} data-testid="publish-rating" /></label>
        <label><input type="checkbox" checked={clearRating} onChange={(e) => setClearRating(e.target.checked)} />{t('清除已发布的评级发布账户', 'Clear the published rating account')}</label>
        <label>{t('存档账户', 'Archive account')}<input value={archiveId} onChange={(e) => setArchiveId(e.target.value)} data-testid="publish-archive" /></label>
        <label><input type="checkbox" checked={clearArchive} onChange={(e) => setClearArchive(e.target.checked)} />{t('清除已发布的存档账户', 'Clear the published archive account')}</label>
        <p className="muted small">{t('输入框留空会保留当前已发布的登记账户和评级发布账户。只有勾选清除才会删掉。', 'An empty field keeps the published registrar and rating account. They are removed only when clear is checked.')}</p>
        <label>{t('托管储备 BTS 最小单位', 'Escrow reserve in BTS units')}<input value={reserve} onChange={(e) => setReserve(e.target.value)} data-testid="publish-reserve" /></label>
        <button type="button" className="ghost" onClick={() => { const next = paramsRecord(); if (!next) { setNote(t('请先填写基金会账户。', 'Enter the foundation account before publishing.')); return; } setNote(null); setPreview(JSON.stringify(next)); }}>{t('预览参数', 'Preview params')}</button>
        <button type="button" className="trade-btn buy" data-testid="publish-params" onClick={() => { const next = paramsRecord(); if (!next) { setNote(t('请先填写基金会账户。', 'Enter the foundation account before publishing.')); return; } setNote(null); void onSign([paramsPublishOp(me, next)]).catch((e: Error) => setNote(e.message)); }}>{t('签名发布参数', 'Sign params')}</button>
        <label>{t('仲裁人，每行一个', 'Arbiters, one per line')}<textarea value={arbiterText} onChange={(e) => setArbiterText(e.target.value)} data-testid="publish-arbiters" /></label>
        <button type="button" className="ghost" onClick={() => setPreview(JSON.stringify({ p: 'cwp2p', v: 1, t: 'arbiter_list', arbiters: arbiterText.split(/\s+/).filter(Boolean), updated: Math.floor(Date.now() / 1000) }))}>{t('预览名单', 'Preview list')}</button>
        <button type="button" className="trade-btn buy" onClick={() => void onSign([arbiterListPublishOp(me, { p: 'cwp2p', v: 1, t: 'arbiter_list', arbiters: arbiterText.split(/\s+/).filter(Boolean), updated: Math.floor(Date.now() / 1000) })]).catch((e: Error) => setNote(e.message))}>{t('签名发布名单', 'Sign the list')}</button>
        <label>{t('仲裁规则', 'Rules')}<textarea value={ruleText} onChange={(e) => setRuleText(e.target.value)} data-testid="publish-rules" /></label>
        <button type="button" className="ghost" onClick={() => { const text = ruleText; setPreview(JSON.stringify({ p: 'cwp2p', v: 1, t: 'arb_rules', ver: (rules?.ver ?? 0) + 1, sha256: sha256Hex(text), text, ts: Math.floor(Date.now() / 1000) })); }}>{t('预览规则', 'Preview rules')}</button>
        <button type="button" className="trade-btn buy" onClick={() => { const text = ruleText; void onSign([rulesPublishOp(me, { p: 'cwp2p', v: 1, t: 'arb_rules', ver: (rules?.ver ?? 0) + 1, sha256: sha256Hex(text), text, ts: Math.floor(Date.now() / 1000) })]).catch((e: Error) => setNote(e.message)); }}>{t('签名发布规则', 'Sign rules')}</button>
        {preview ? <pre data-testid="publish-preview">{preview}</pre> : null}
        {note ? <p className="hint warn-t">{note}</p> : null}
        <p className="muted small">{t('存储键', 'Storage key')} {PUBLISH_KEY}</p>
      </form>
    </section>
  );
}

async function createEscrows(me: string, count: string, spare: string, memoKey: string, onSign: (ops: [string, Record<string, unknown>][]) => Promise<void>, setNames: (names: string[]) => void, setPoolText: (text: string) => void, setNote: (note: string | null) => void, t: (zh: string, en: string) => string) {
  const all = [...namesFor('cwp2p-esc', Number(count)), ...namesFor('cwp2p-bak', Number(spare))];
  setNames(all);
  setNote(null);
  if (!all.length) return;
  try {
    await onSign(all.map((name) => escrowCreateOp(me, name, memoKey)));
    const api = p2pConfig.apiUrls[0];
    if (!api) return;
    const found = await lookupAccountNames(api, all);
    const ids = found.filter((id): id is string => !!id);
    if (ids.length) setPoolText(ids.join('\n'));
    const missing = all.filter((_, index) => !found[index]);
    if (missing.length) setNote(`${t('还没查到这些名字，确认上链后可以再填账户号：', 'These names are not on chain yet. Fill the ids after they confirm:')} ${missing.join(' ')}`);
  } catch (e) {
    setNote((e as Error).message);
  }
}

async function writePool(me: string, text: string, remove: boolean, onSign: (ops: [string, Record<string, unknown>][]) => Promise<void>, setBlocked: (ids: string[]) => void, setNote: (note: string | null) => void, t: (zh: string, en: string) => string) {
  setNote(null);
  setBlocked([]);
  let ids: string[];
  try { ids = poolAccountIds(text.split(/[\s,，]+/)); } catch (e) { setNote((e as Error).message); return; }
  if (!remove) {
    const api = p2pConfig.apiUrls[0];
    if (!api) { setNote(t('读不到节点，没有核对权限，不能写入。', 'No node is configured, so authority was not checked and nothing was written.')); return; }
    const accounts = await loadAccounts(api, ids).catch(() => null);
    if (!accounts) { setNote(t('读不到账户权限，不能写入。', 'Account authority could not be read, so nothing was written.')); return; }
    const blocked = ids.filter((id) => {
      const account = accounts.get(id);
      const owner = account?.owner as AuthorityView | undefined;
      const active = account?.active as AuthorityView | undefined;
      return !(platformStillControls(owner, me) && platformStillControls(active, me));
    });
    if (blocked.length) { setBlocked(blocked); return; }
  }
  try { await onSign([remove ? poolRemoveOp(me, ids) : poolWriteOp(me, ids)]); } catch (e) { setNote((e as Error).message); }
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
                <td><AccountLabel id={id} href={`#/m/${id}`} /></td>
                <td>{deposit ? <AccountLabel id={deposit} /> : '—'} · {ok ? t('通过', 'Ok') : t('未通过', 'Not verified')}</td>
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
  useResolveAccountNames(rows.flatMap((row) => row.transfers.map((item) => item.to)));
  if (!rows.length) return <p className="muted small">{t('这个保证金账户上还没有待处理提案。', 'This deposit account has no open proposal.')}</p>;
  return (
    <ul data-testid="slash-found">
      {rows.map((row) => (
        <li key={row.id}><button type="button" className="ghost" onClick={() => onPick(row.id, null)}>{row.id}</button> {row.transfers.map((item) => `${item.amount} ${item.asset} → ${displayAccountName(item.to)}`).join('，')}</li>
      ))}
    </ul>
  );
}

function PlatformDetail({ order }: { order: OrderView }) {
  const t = useT();
  useResolveAccountNames([order.order.escrow, order.parties.fiatPayer, order.parties.coinSeller, order.parties.merchant, order.order.backup_arbiter, order.order.arbiter]);
  return (
    <div className="detail" data-testid="platform-detail">
      <h2>{t('订单详情', 'Order')}</h2>
      <p className="muted">{order.id}</p>
      <div className="confirm-grid">
        <span>{t('状态', 'Status')}</span><b>{t(STATUS_LABEL[order.state][0], STATUS_LABEL[order.state][1])}</b>
        <span>{t('托管账户', 'Escrow')}</span><b><AccountLabel id={order.order.escrow} /></b>
        <span>{t('买家', 'Buyer')}</span><b><AccountLabel id={order.parties.fiatPayer} /></b>
        <span>{t('卖币方', 'Coin seller')}</span><b><AccountLabel id={order.parties.coinSeller} /></b>
        <span>{t('商家', 'Merchant')}</span><b><AccountLabel id={order.parties.merchant} href={`#/m/${order.parties.merchant}`} /></b>
        <span>{t('备用仲裁人', 'Backup')}</span><b><AccountLabel id={order.order.backup_arbiter} /></b>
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
      const hay = [order.id, order.parties.user, order.parties.merchant, order.parties.fiatPayer, order.order.arbiter, order.order.backup_arbiter ?? '', displayAccountName(order.parties.user), displayAccountName(order.parties.merchant), displayAccountName(order.parties.fiatPayer), displayAccountName(order.order.arbiter), displayAccountName(order.order.backup_arbiter)].join(' ').toLowerCase();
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
