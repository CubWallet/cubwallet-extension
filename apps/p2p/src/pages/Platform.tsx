import React, { useEffect, useState } from 'react';
import { listOrders } from '../lib/api';
import { p2pConfig } from '../lib/config';
import { formatUsdAmount } from '../lib/format';
import { statusLabel } from '../lib/labels';
import type { Order } from '../lib/types';
import { useReloadClock } from '../lib/refresh';
import { useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';
import { useSession } from '../lib/session-ctx';
import { useResolveAccountNames } from '../lib/account-names-ctx';
import { AccountLabel } from '../components/AccountLabel';

export function PlatformPage({ id }: { id?: string }) {
  const t = useT();
  const wallet = useWallet();
  const session = useSession();
  const me = wallet.account?.id ?? null;
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick] = useReloadClock();
  const allowed = me === p2pConfig.platformAccount || wallet.account?.name === p2pConfig.platformName;

  useEffect(() => {
    let alive = true;
    if (!allowed || !session.session) { setOrders([]); return; }
    listOrders().then((rows) => { if (alive) setOrders(rows); }).catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [allowed, session.session, tick]);

  const selected = id ? (orders ?? []).find((order) => order.id === id) : undefined;
  const halted = [...new Set((orders ?? []).filter((order) => order.halted).map((order) => order.merchant))];
  const merchants = [...new Set((orders ?? []).map((order) => order.merchant))];
  useResolveAccountNames([me, p2pConfig.platformAccount, ...merchants, ...(orders ?? []).flatMap((order) => [order.trade_account, order.user])]);

  return (
    <section className="page" data-testid="platform-page">
      <h1>{t('平台', 'Platform')}</h1>
      <p className="muted small">{t('查看商家固定交易多签、对账和熔断。', 'Review merchant trade multisigs, reconciliation and halts.')}</p>
      {!allowed ? <p className="muted">{t('请使用平台账户登录后查看。', 'Log in with the platform account to view this page.')}</p> : null}
      {error ? <p className="hint warn-t">{error}</p> : null}
      {halted.length ? <div className="banner warn" data-testid="platform-halted">{t('已熔断商家：', 'Halted merchants: ')}{halted.map((item) => <AccountLabel key={item} id={item} />)}</div> : null}
      <h2>{t('商家多签', 'Merchant multisigs')}</h2>
      <ul data-testid="platform-merchants">
        {merchants.map((merchant) => {
          const sample = (orders ?? []).find((order) => order.merchant === merchant);
          return <li key={merchant}><AccountLabel id={merchant} /> → <AccountLabel id={sample?.trade_account} /></li>;
        })}
      </ul>
      <h2>{t('订单', 'Orders')}</h2>
      <table className="ads" data-testid="platform-orders">
        <thead><tr><th>{t('订单', 'Order')}</th><th>{t('商家', 'Merchant')}</th><th>{t('状态', 'Status')}</th><th>{t('数量', 'Amount')}</th></tr></thead>
        <tbody>
          {(orders ?? []).map((order) => (
            <tr key={order.id}>
              <td><a href={`#/platform/${order.id}`}>{order.id}</a></td>
              <td><AccountLabel id={order.merchant} /></td>
              <td>{t(statusLabel(order.status)[0], statusLabel(order.status)[1])}</td>
              <td>{formatUsdAmount(order.amount)} USD</td>
            </tr>
          ))}
        </tbody>
      </table>
      {selected ? <p data-testid="platform-order-detail">{selected.id} · {selected.trade_account} · {selected.chain?.release_txid ?? selected.chain?.incoming_txid ?? '—'}</p> : null}
    </section>
  );
}
