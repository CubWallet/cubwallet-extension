import React, { useEffect, useState } from 'react';
import { p2pConfig, resolveConfig } from '../lib/config';
import { escalateOp, rulingProposal } from '../lib/later';
import { formatRemain, STATUS_LABEL } from '../lib/labels';
import { remainSecs } from '../lib/flow';
import type { OrderView } from '../lib/machine';
import { ordersFromSnapshot } from '../lib/orders';
import { loadSnapshot } from '../lib/reader';
import { useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';

export function ArbiterPage() {
  const t = useT();
  const wallet = useWallet();
  const me = wallet.account?.id ?? null;
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [foundation, setFoundation] = useState<string | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    if (!me) return;
    loadSnapshot(p2pConfig).then(async (snap) => {
      const resolved = resolveConfig(p2pConfig, snap.published);
      const clock = snap.headTime ?? Math.floor(Date.now() / 1000);
      if (alive) { setNow(clock); setFoundation(resolved.foundation); }
      const rows = await ordersFromSnapshot(snap, { now: clock, platform: resolved.platform, foundation: resolved.foundation, arbiters: resolved.arbiters, ratingPublisher: resolved.ratingPublisher, limits: resolved.limits });
      if (alive) setOrders(rows.filter((order) => order.order.arbiter === me || order.order.backup_arbiter === me));
    }).catch((e: Error) => { if (alive) setMessage(e.message); });
    return () => { alive = false; };
  }, [me]);

  const open = orders.filter((order) => !order.terminal && (order.state === 'negotiating' || order.state === 'paid' || order.state === 'locked' || order.state === 'nopay' || order.state === 'nopay_claim'));
  const closed = orders.filter((order) => order.resolvedTime && order.disputeTime);
  const onTime = closed.filter((order) => (order.resolvedTime ?? 0) - (order.disputeTime ?? 0) <= 86400);
  const avg = closed.length ? Math.round(closed.reduce((sum, order) => sum + ((order.resolvedTime ?? 0) - (order.disputeTime ?? 0)), 0) / closed.length / 60) : null;

  async function send(ops: [string, Record<string, unknown>][]) {
    setMessage(null);
    try { await wallet.sign(ops); setMessage(t('已提交给钱包。', 'Sent to the wallet.')); }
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
            return (
              <tr key={order.id}>
                <td><a href={`#/order/${order.id}`}>{order.id.slice(0, 10)}…</a>{late ? <div className="hint warn-t">{t('已超过 24 小时', 'Past 24 hours')}</div> : null}</td>
                <td>{t(STATUS_LABEL[order.state][0], STATUS_LABEL[order.state][1])}</td>
                <td>{formatRemain(left)}</td>
                <td className="trade-col">
                  {foundation && me ? <button type="button" className="trade-btn sell" onClick={() => void send([rulingProposal(me, order, 'seller', foundation, now)])}>{t('裁决给卖币方', 'Rule for the seller')}</button> : <span className="muted small">{t('基金会账户还没配置，不能构造保证金分配。', 'The foundation account is not configured, so the bond split cannot be built.')}</span>}
                  {order.order.backup_arbiter && late && me ? <button type="button" className="ghost" onClick={() => void send([escalateOp(me, order.id, order.order.arbiter, order.order.backup_arbiter!, now)])}>{t('转备用仲裁人', 'Escalate')}</button> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {message ? <p className="hint">{message}</p> : null}
    </section>
  );
}
