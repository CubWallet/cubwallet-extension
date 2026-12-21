import React, { useEffect, useState } from 'react';
import { p2pConfig, resolveConfig } from '../lib/config';
import { fiatWords, formatRemain, STATUS_LABEL, userOrderStatus } from '../lib/labels';
import { useReloadClock } from '../lib/refresh';
import { cnyLimit } from '../lib/listing';
import { remainSecs, type AuthorityView } from '../lib/flow';
import type { OrderView } from '../lib/machine';
import { loadOrdersFor, ordersFromSnapshot } from '../lib/orders';
import { loadAccounts, loadSnapshot } from '../lib/reader';
import { useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';
import { useResolveAccountNames } from '../lib/account-names-ctx';
import { AccountLabel } from '../components/AccountLabel';

export function OrdersPage() {
  const t = useT();
  const wallet = useWallet();
  const [orders, setOrders] = useState<OrderView[] | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [error, setError] = useState<string | null>(null);
  const [tick] = useReloadClock();
  const [registrar, setRegistrar] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<Awaited<ReturnType<typeof loadAccounts>> | null>(null);
  const [partyGap, setPartyGap] = useState(false);

  useEffect(() => {
    let alive = true;
    if (!wallet.account) { setOrders([]); return; }
    setOrders(null);
    loadSnapshot(p2pConfig).then(async (snap) => {
      const resolved = resolveConfig(p2pConfig, snap.published);
      const clock = snap.headTime ?? Math.floor(Date.now() / 1000);
      if (alive) { setNow(clock); setRegistrar(resolved.registrar); }
      const ctx = { now: clock, platform: resolved.platform, foundation: resolved.foundation, arbiters: resolved.arbiters, ratingPublisher: resolved.ratingPublisher, limits: resolved.limits };
      const loaded = snap.customOps.length ? { orders: await ordersFromSnapshot(snap, ctx), partyGap: false } : await loadOrdersFor([wallet.account!.id], ctx);
      const mine = wallet.account!.id;
      const mineRows = loaded.orders.filter((order) => order.parties.user === mine || order.parties.merchant === mine);
      if (alive) setPartyGap(loaded.partyGap);
      if (alive) setOrders(mineRows);
      if (snap.node) loadAccounts(snap.node, [...new Set(mineRows.map((order) => order.order.escrow))]).then((found) => { if (alive) setAccounts(found); }).catch(() => {});
    }).catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [wallet.account, tick]);

  useResolveAccountNames((orders ?? []).flatMap((order) => [order.parties.user, order.parties.merchant, order.parties.fiatPayer, order.parties.coinSeller, order.order.escrow, order.order.arbiter, order.order.backup_arbiter]));

  return (
    <section className="page" data-testid="orders-page">
      <h1>{t('订单', 'Orders')}</h1>
      {!wallet.account ? <p className="muted">{t('连接钱包后可以看到自己参与的订单。', 'Connect the wallet to see your orders.')}</p> : null}
      {error ? <p className="hint warn-t">{error}</p> : null}
      {partyGap ? <p className="hint warn-t" data-testid="orders-party-gap">{t('有账户的自定义记录没读全。只写在这些账户上的订单可能没列出来。', 'Custom records for some accounts could not be read. Orders that exist only on those accounts may be missing.')}</p> : null}
      {wallet.account && orders === null ? <p className="muted">{t('正在读取订单…', 'Reading orders…')}</p> : null}
      {orders && orders.length === 0 && wallet.account ? <p className="muted" data-testid="orders-empty">{t('还没有订单。', 'No orders yet.')}</p> : null}
      {orders && orders.length > 0 ? (
        <table className="ads" data-testid="orders-table">
          <thead><tr><th>{t('订单', 'Order')}</th><th>{t('角色', 'Role')}</th><th>{t('对方', 'Counterparty')}</th><th>{t('金额', 'Amount')}</th><th>{t('状态', 'Status')}</th><th>{t('剩余', 'Left')}</th></tr></thead>
          <tbody>
            {orders.map((order) => {
              const mine = wallet.account?.id === order.parties.user ? t('下单用户', 'Taker') : t('商家', 'Merchant');
              const other = wallet.account?.id === order.parties.user ? order.parties.merchant : order.parties.user;
              const left = order.state === 'ordered' ? remainSecs(order.orderTime, order.acceptSecs, now) : order.state === 'locked' ? remainSecs(order.lockTime, order.paySecs, now) : order.state === 'paid' ? remainSecs(order.paidTime, order.releaseSecs, now) : null;
              return (
                <tr key={order.id}>
                  <td><a href={`#/order/${order.id}`} data-testid="order-link">{order.id.slice(0, 10)}…</a></td>
                  <td>{mine}</td>
                  <td><AccountLabel id={other} href={other === order.parties.merchant ? `#/m/${other}` : undefined} /></td>
                  <td>{t(fiatWords(wallet.account?.id, order.parties.fiatPayer, order.parties.coinSeller)[0], fiatWords(wallet.account?.id, order.parties.fiatPayer, order.parties.coinSeller)[1])} {cnyLimit(order.order.amount.amount, order.order.price) ?? '—'}</td>
                  <td>{(() => { const account = accounts?.get(order.order.escrow); const custom = userOrderStatus(order, wallet.account?.id ?? null, { owner: account?.owner as AuthorityView | undefined, active: account?.active as AuthorityView | undefined, registrar }); return custom ? t(custom[0], custom[1]) : t(STATUS_LABEL[order.state][0], STATUS_LABEL[order.state][1]); })()}{order.transferGap ? <div className="hint warn-t" data-testid="order-history-gap">{t('转账历史不完整', 'Transfer history incomplete')}</div> : null}</td>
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
