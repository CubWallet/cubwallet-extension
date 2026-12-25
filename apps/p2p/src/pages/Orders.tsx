import React, { useEffect, useState } from 'react';
import { listOrders } from '../lib/api';
import { cnyLimit, formatRemain, remainSecs } from '../lib/format';
import { fiatWords, statusLabel } from '../lib/labels';
import type { Order } from '../lib/types';
import { useReloadClock } from '../lib/refresh';
import { useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';
import { useSession } from '../lib/session-ctx';
import { useResolveAccountNames } from '../lib/account-names-ctx';
import { AccountLabel } from '../components/AccountLabel';

export function OrdersPage() {
  const t = useT();
  const wallet = useWallet();
  const session = useSession();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [tick] = useReloadClock();

  useEffect(() => {
    const timer = setInterval(() => setNow((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let alive = true;
    if (!wallet.account || !session.session) { setOrders([]); return; }
    setOrders(null);
    listOrders().then((rows) => { if (alive) setOrders(rows); }).catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [wallet.account, session.session, tick]);

  useEffect(() => session.subscribe((event) => {
    if (event.type === 'order') {
      setOrders((current) => upsert(current, event.order));
    }
  }), [session]);

  useResolveAccountNames((orders ?? []).flatMap((order) => [order.user, order.merchant, order.buyer, order.seller, order.trade_account]));

  return (
    <section className="page" data-testid="orders-page">
      <h1>{t('订单', 'Orders')}</h1>
      {!wallet.account ? <p className="muted">{t('连接钱包后可以看到自己参与的订单。', 'Connect the wallet to see your orders.')}</p> : null}
      {wallet.account && !session.session ? <p className="muted">{t('请先登录订单服务。', 'Log in to the order service first.')}</p> : null}
      {error ? <p className="hint warn-t">{error}</p> : null}
      {wallet.account && session.session && orders === null ? <p className="muted">{t('正在读取订单…', 'Reading orders…')}</p> : null}
      {orders && orders.length === 0 && wallet.account && session.session ? <p className="muted" data-testid="orders-empty">{t('还没有订单。', 'No orders yet.')}</p> : null}
      {orders && orders.length > 0 ? (
        <table className="ads" data-testid="orders-table">
          <thead><tr><th>{t('订单', 'Order')}</th><th>{t('角色', 'Role')}</th><th>{t('对方', 'Counterparty')}</th><th>{t('金额', 'Amount')}</th><th>{t('状态', 'Status')}</th><th>{t('剩余', 'Left')}</th></tr></thead>
          <tbody>
            {orders.map((order) => {
              const mine = wallet.account?.id === order.merchant ? t('商家', 'Merchant') : t('下单用户', 'Taker');
              const other = wallet.account?.id === order.merchant ? order.user : order.merchant;
              const left = remainSecs(order.created_at, deadlineWindow(order), now);
              return (
                <tr key={order.id}>
                  <td><a href={`#/order/${order.id}`} data-testid="order-link">{order.id}</a></td>
                  <td>{mine}</td>
                  <td><AccountLabel id={other} href={other === order.merchant ? `#/m/${other}` : undefined} /></td>
                  <td>{t(fiatWords(wallet.account?.id, order.buyer, order.seller)[0], fiatWords(wallet.account?.id, order.buyer, order.seller)[1])} {order.fiat_amount || cnyLimit(order.amount, order.price) || '—'}</td>
                  <td>{t(statusLabel(order.status)[0], statusLabel(order.status)[1])}</td>
                  <td>{formatRemain(left)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

function upsert(current: Order[] | null, order: Order): Order[] {
  const rows = current ?? [];
  const index = rows.findIndex((item) => item.id === order.id);
  if (index < 0) return [order, ...rows];
  const next = rows.slice();
  next[index] = order;
  return next;
}

function deadlineWindow(order: Order): number | null {
  const deadline = order.deadlines?.pay ?? order.deadlines?.accept ?? order.deadlines?.release ?? order.deadlines?.confirm ?? order.deadlines?.fiat;
  if (deadline == null) return null;
  return Math.max(0, deadline - order.created_at);
}
