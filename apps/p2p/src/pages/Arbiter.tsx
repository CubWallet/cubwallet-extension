import React, { useEffect, useState } from 'react';
import { p2pConfig, resolveConfig } from '../lib/config';
import { escalateOp, isRulingTransfer, resolvedOp, rulingLines, rulingProposal, rulingSplit } from '../lib/later';
import { extraRefunds, orderFoundation, remainSecs, rulingFromTransfers } from '../lib/flow';
import { guardEnding } from './OrderTools';
import { useReloadClock } from '../lib/refresh';
import { useProposals } from './OrderTools';
import type { ChainOp } from '../lib/events';
import { openText, unpackBody } from '../lib/payinfo';
import { formatRemain, STATUS_LABEL } from '../lib/labels';
import type { OrderView } from '../lib/machine';
import { ordersFromSnapshot } from '../lib/orders';
import { loadSnapshot, type ListedAd } from '../lib/reader';
import { useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';
import { displayAccountName, replaceAccountIds } from '../lib/account-names';
import { useResolveAccountNames } from '../lib/account-names-ctx';
import { AccountLabel } from '../components/AccountLabel';

export function ArbiterPage() {
  const t = useT();
  const wallet = useWallet();
  const me = wallet.account?.id ?? null;
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [ops, setOps] = useState<ChainOp[]>([]);
  const [foundation, setFoundation] = useState<string | null>(null);
  const [ads, setAds] = useState<ListedAd[]>([]);
  const [registrar, setRegistrar] = useState<string | null>(null);
  const [archive, setArchive] = useState<string | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [message, setMessage] = useState<string | null>(null);
  const [tick, bump] = useReloadClock();

  useEffect(() => {
    let alive = true;
    if (!me) return;
    loadSnapshot(p2pConfig).then(async (snap) => {
      const resolved = resolveConfig(p2pConfig, snap.published);
      const clock = snap.headTime ?? Math.floor(Date.now() / 1000);
      if (alive) { setNow(clock); setFoundation(resolved.foundation); setRegistrar(resolved.registrar); setArchive(resolved.archiveConflict ? null : resolved.archive); setOps(snap.customOps); setAds(snap.ads); }
      const rows = await ordersFromSnapshot(snap, { now: clock, platform: resolved.platform, foundation: resolved.foundation, arbiters: resolved.arbiters, ratingPublisher: resolved.ratingPublisher, limits: resolved.limits });
      if (alive) setOrders(rows.filter((order) => order.order.arbiter === me || order.order.backup_arbiter === me));
    }).catch((e: Error) => { if (alive) setMessage(e.message); });
    return () => { alive = false; };
  }, [me, tick]);

  const open = orders.filter((order) => !order.terminal && (order.disputeTime != null || order.state === 'negotiating' || order.state === 'paid' || order.state === 'locked' || order.state === 'nopay' || order.state === 'nopay_claim'));
  const closed = orders.filter((order) => order.resolvedTime && order.disputeTime);
  const onTime = closed.filter((order) => (order.resolvedTime ?? 0) - (order.disputeTime ?? 0) <= 86400);
  const avg = closed.length ? Math.round(closed.reduce((sum, order) => sum + ((order.resolvedTime ?? 0) - (order.disputeTime ?? 0)), 0) / closed.length / 60) : null;
  useResolveAccountNames(orders.flatMap((order) => [order.parties.user, order.parties.merchant, order.parties.coinBuyer, order.parties.coinSeller, order.order.escrow, order.order.arbiter, order.order.backup_arbiter, foundation]));

  async function send(ops: [string, Record<string, unknown>][]) {
    setMessage(null);
    try { await wallet.sign(ops); setMessage(t('已提交给钱包。', 'Sent to the wallet.')); bump(); }
    catch (e) { setMessage((e as Error).message); }
  }

  return (
    <section className="page" data-testid="arbiter-page">
      <h1>{t('仲裁', 'Arbiter')}</h1>
      {!me ? <p className="muted">{t('连接钱包后可以看到分配给你的争议。', 'Connect the wallet to see disputes assigned to you.')}</p> : null}
      {me ? <p data-testid="arbiter-stats">{t('按时裁决', 'On time')} {closed.length ? `${Math.round(onTime.length / closed.length * 100)}%` : '—'} | {t('平均处理', 'Average')} {avg == null ? '—' : `${avg} ${t('分钟', 'min')}`}</p> : null}
      <p className="muted small">{t('评级发布账户还没配置时，这里只显示由订单算出来的按时裁决率和平均处理时间。', 'Until a rating publisher is configured, this page only shows the on-time rate and average time computed from orders.')}</p>
      <table className="ads" data-testid="arbiter-queue">
        <thead><tr><th>{t('订单', 'Order')}</th><th>{t('状态', 'Status')}</th><th>{t('剩余', 'Left')}</th><th /></tr></thead>
        <tbody>
          {open.length === 0 ? <tr><td colSpan={4} className="muted">{t('没有待处理的争议。', 'No open disputes.')}</td></tr> : null}
          {open.map((order) => {
            const late = order.disputeTime != null && now > order.disputeTime + 86400;
            const left = order.disputeTime != null ? remainSecs(order.disputeTime, 86400, now) : null;
            const fund = orderFoundation(foundation, order.order, ads);
            return (
              <tr key={order.id}>
                <td><a href={`#/order/${order.id}`}>{order.id.slice(0, 10)}…</a>{late ? <div className="hint warn-t">{t('已超过 24 小时', 'Past 24 hours')}</div> : null}</td>
                <td>{t(STATUS_LABEL[order.state][0], STATUS_LABEL[order.state][1])}</td>
                <td>{formatRemain(left)}</td>
                <td className="trade-col">
                  {me && fund ? <RulingBox order={order} me={me} foundation={fund} registrar={registrar} archive={archive} now={now} onSign={send} /> : <span className="muted small">{t('基金会账户还没配置，不能构造保证金分配。', 'The foundation account is not configured, so the bond split cannot be built.')}</span>}
                  {order.order.backup_arbiter && late && me ? <button type="button" className="ghost" onClick={() => void send([escalateOp(me, order.id, order.order.arbiter, order.order.backup_arbiter!, now)])}>{t('转备用仲裁人', 'Escalate')}</button> : null}
                  <Statements order={order} ops={ops} me={me} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {me ? <RefundQueue orders={orders.filter((order) => order.state === 'expired' && BigInt(order.userBond || '0') > BigInt(order.userBondOut || '0'))} /> : null}
      {message ? <p className="hint">{message}</p> : null}
    </section>
  );
}

export function RulingBox({ order, me, foundation, registrar, archive, now, onSign }: { order: OrderView; me: string; foundation: string; registrar: string | null; archive: string | null; now: number; onSign: (ops: [string, Record<string, unknown>][]) => Promise<void> }) {
  const t = useT();
  const [winner, setWinner] = useState<'buyer' | 'seller'>('seller');
  const [usdTo, setUsdTo] = useState<'buyer' | 'seller'>('seller');
  const [fraud, setFraud] = useState(false);
  const [splitNote, setSplitNote] = useState<string | null>(null);
  const [ruleNote, setRuleNote] = useState<string | null>(null);
  const proposals = useProposals(order.order.escrow);
  const hit = proposals.find((item) => isRulingTransfer(item.transfers, me, foundation));
  const derived = hit ? rulingFromTransfers(order, hit.transfers, registrar) : null;
  const extras = extraRefunds(order, registrar);
  useResolveAccountNames([order.parties.coinBuyer, order.parties.coinSeller, order.order.arbiter, foundation, me, ...extras.map((row) => row.to)]);
  return (
    <div data-testid="ruling-box">
      <ul className="muted small" data-testid="ruling-lines">{rulingLines(order, winner, foundation, me, usdTo).map((line) => <li key={line}>{replaceAccountIds(line)}</li>)}</ul>
      {extras.length ? <p className="muted small">{t('另有不属于双方的转入，会按原路退回：', 'Other incoming amounts will be returned:')} {extras.map((row) => `${row.amount} → ${displayAccountName(row.to)}`).join('，')}</p> : null}
      <label><input type="checkbox" checked={fraud} onChange={(e) => setFraud(e.target.checked)} />{t('理由记为欺诈', 'Record the reason as fraud')}</label>
      <div className="inline-form">
        <button type="button" className={winner === 'buyer' ? 'trade-btn buy' : 'ghost'} data-testid="rule-buyer" onClick={() => setWinner('buyer')}>{t('保证金给买币方', 'Bond to the buyer')}</button>
        <button type="button" className={winner === 'seller' ? 'trade-btn sell' : 'ghost'} data-testid="rule-seller" onClick={() => setWinner('seller')}>{t('保证金给卖币方', 'Bond to the seller')}</button>
        {BigInt(order.coinIn) > 0n ? <button type="button" className={usdTo === 'buyer' ? 'trade-btn buy' : 'ghost'} data-testid="usd-buyer" onClick={() => setUsdTo('buyer')}>{t('交易币给买币方', 'Coins to the buyer')}</button> : null}
        {BigInt(order.coinIn) > 0n ? <button type="button" className={usdTo === 'seller' ? 'trade-btn sell' : 'ghost'} data-testid="usd-seller" onClick={() => setUsdTo('seller')}>{t('交易币退卖币方', 'Coins back to the seller')}</button> : null}
        <button type="button" className="ghost" data-testid="rule-sign" onClick={() => void guardEnding(archive, order.order.escrow, rulingProposal(me, order, winner, foundation, now, usdTo, extras, archive), (ops) => onSign([...ops, resolvedOp(me, order.id, winner, fraud ? 'fraud' : 'ruling', now)]), setRuleNote, t)}>{t('签名裁决', 'Sign the ruling')}</button>
      </div>
      {hit ? <button type="button" className="ghost" data-testid="write-split" onClick={() => { if (!derived) { setSplitNote(t('从提案里读不出胜诉方或交易币去向，先不要写入分配记录。', 'The winner or coin destination could not be read from the proposal, so the split was not written.')); return; } setSplitNote(null); void onSign([rulingSplit(me, order, derived.winner, hit.id, now, derived.usdTo)]); }}>{t('写入分配记录', 'Write the split')} {hit.id}</button> : <p className="muted small">{t('提案上链后可以写入分配记录。', 'The split record can be written after the proposal is on chain.')}</p>}
      {ruleNote ? <p className="hint warn-t" data-testid="rule-note">{ruleNote}</p> : null}
      {splitNote ? <p className="hint warn-t" data-testid="split-note">{splitNote}</p> : null}
    </div>
  );
}

function RefundQueue({ orders }: { orders: OrderView[] }) {
  const t = useT();
  if (!orders.length) return null;
  return (
    <section data-testid="arbiter-refunds">
      <h2>{t('待批准的保证金退回', 'Bond refunds to approve')}</h2>
      <ul>{orders.map((order) => <li key={order.id}><a href={`#/order/${order.id}`}>{order.id.slice(0, 10)}…</a> {t('打开订单后可以批准退回提案。', 'Open the order to approve the refund.')}</li>)}</ul>
    </section>
  );
}

function Statements({ order, ops, me }: { order: OrderView; ops: readonly ChainOp[]; me: string | null }) {
  const t = useT();
  const wallet = useWallet();
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [chat, setChat] = useState<string[]>([]);
  const rows: { kind: 'statement' | 'key' | 'msg'; role: string; from: string; nonce: string; cipher: string; payer: string }[] = [];
  for (const op of ops) {
    if (op.op.type !== 'custom' || !op.op.data || typeof op.op.data !== 'object') continue;
    const data = op.op.data as { t?: string; o?: string; from_key?: string; nonce?: string; cipher?: string; role?: string; to?: string };
    if (data.o !== order.id || !data.nonce || !data.cipher) continue;
    if (data.t === 'statement' && data.from_key) rows.push({ kind: 'statement', role: data.role ?? '', from: data.from_key, nonce: data.nonce, cipher: data.cipher, payer: op.op.payer });
    else if (data.t === 'chat_key' && data.to === me && data.from_key) rows.push({ kind: 'key', role: '', from: data.from_key, nonce: data.nonce, cipher: data.cipher, payer: op.op.payer });
    else if (data.t === 'msg') rows.push({ kind: 'msg', role: '', from: '', nonce: data.nonce, cipher: data.cipher, payer: op.op.payer });
  }
  const statements = rows.filter((row) => row.kind === 'statement');
  useResolveAccountNames(rows.map((row) => row.payer));
  if (!statements.length && !rows.some((row) => row.kind === 'msg')) return null;
  return (
    <div data-testid="arbiter-statements">
      <p>{t('点下面的按钮后，钱包会逐条确认解密。每一方的陈述分开显示。', 'After you click, the wallet confirms each decryption. Each side’s statement is shown separately.')}</p>
      {statements.map((row) => <p key={row.nonce} data-testid="statement-line">{row.role}: {texts[row.nonce] ?? t('加密陈述', 'Encrypted statement')}</p>)}
      {chat.map((line) => <p key={line} data-testid="arbiter-chat">{line}</p>)}
      {me ? <button type="button" className="ghost" data-testid="read-statements" onClick={() => void (async () => {
        const next: Record<string, string> = {};
        for (const row of statements) {
          const opened = await wallet.memo({ action: 'decrypt', account: me, peer: row.from, purpose: `解开 ${row.role} 的陈述`, nonce: row.nonce, cipher: row.cipher });
          if (opened.text) next[row.nonce] = opened.text;
        }
        setTexts(next);
        const keyRow = rows.find((row) => row.kind === 'key');
        if (!keyRow) return;
        const key = await wallet.memo({ action: 'decrypt', account: me, peer: keyRow.from, purpose: `解开订单 ${order.id.slice(0, 10)} 的聊天密钥`, nonce: keyRow.nonce, cipher: keyRow.cipher });
        if (!key.text || !/^[0-9a-f]{64}$/i.test(key.text)) return;
        const bytes = Uint8Array.from(key.text.match(/../g) ?? [], (hex) => Number.parseInt(hex, 16));
        const lines: string[] = [];
        for (const row of rows.filter((item) => item.kind === 'msg')) {
          const body = await openText(bytes, row.nonce, row.cipher).catch(() => null);
          if (body) lines.push(`${displayAccountName(row.payer)}: ${unpackBody(body).text}`);
        }
        setChat(lines);
      })()}>{t('查看各方陈述和聊天', 'Read each statement and the chat')}</button> : null}
    </div>
  );
}
