import type { OrderState, OrderView } from './machine';
import { escrowAuthorityIssue, platformStillControls, type AuthorityView } from './flow';

/** 看法币的人如果是付款方，写应付；如果是收法币的卖币方，写应收。 */
export function fiatWords(viewer: string | null | undefined, fiatPayer: string, coinSeller: string): [string, string] {
  if (viewer && viewer === fiatPayer) return ['应付 CNY', 'You pay CNY'];
  if (viewer && viewer === coinSeller) return ['应收 CNY', 'You receive CNY'];
  return ['金额', 'Fiat'];
}

export const STATUS_LABEL: Record<OrderState, [string, string]> = {
  unfunded: ['保证金未到账', 'Bond not received'],
  ordered: ['等待接受', 'Waiting for acceptance'],
  accepted: ['等待转入', 'Waiting for coins'],
  locked: ['已锁币', 'Coins locked'],
  paid: ['已付款', 'Marked paid'],
  negotiating: ['协商中', 'Negotiating'],
  done: ['已完成', 'Completed'],
  settled: ['协商取消', 'Settled'],
  ruled: ['已裁决', 'Ruled'],
  expired: ['已过期', 'Expired'],
  nopay: ['未付款', 'Unpaid'],
  nopay_claim: ['未付款争议', 'Unpaid claim'],
  nopay_dispute: ['未付款争议结束', 'Unpaid claim closed'],
  nopay_refund: ['未付款已退回', 'Unpaid refund'],
};

/** 下单用户看到的分配进度。商家侧仍用「等待接受」。权限还没读到时不猜测。 */
export function userOrderStatus(order: OrderView, viewer: string | null, auth?: { owner?: AuthorityView | null; active?: AuthorityView | null; registrar?: string | null } | null): [string, string] | null {
  if (!viewer || viewer !== order.parties.user) return null;
  const held = registrarHolds(auth?.owner, auth?.active, auth?.registrar ?? null);
  const assigned = authorityReady(order, auth?.owner, auth?.active, auth?.registrar ?? null);
  if (order.state === 'ordered' && held) return ['等待分配托管账户', 'Waiting for escrow assignment'];
  const stuck = BigInt(order.userBond || '0') > BigInt(order.userBondOut || '0');
  if (order.state === 'expired' && stuck && held) return ['未分配，可由登记账户退回保证金', 'Not assigned. The registrar can return the bond.'];
  if (order.state === 'expired' && stuck && assigned) return ['已分配，请在订单页发起退回提案', 'Assigned. Open the order and propose the refund.'];
  return null;
}

function registrarHolds(owner: AuthorityView | null | undefined, active: AuthorityView | null | undefined, registrar: string | null): boolean {
  return !!registrar && platformStillControls(owner, registrar) && platformStillControls(active, registrar);
}

function authorityReady(order: OrderView, owner: AuthorityView | null | undefined, active: AuthorityView | null | undefined, registrar: string | null): boolean {
  const expect = {
    buyer: order.parties.coinBuyer,
    seller: order.parties.coinSeller,
    arbiter: order.order.arbiter,
    ...(order.order.backup_arbiter ? { backup: order.order.backup_arbiter } : {}),
    registrar,
  };
  return escrowAuthorityIssue(owner, expect) === null && escrowAuthorityIssue(active, expect) === null;
}

export function formatRemain(secs: number | null): string {
  if (secs == null) return '—';
  if (secs <= 0) return '已到时';
  const hours = Math.floor(secs / 3600);
  const minutes = Math.floor((secs % 3600) / 60);
  const rest = secs % 60;
  if (hours > 0) return `${hours} 小时 ${minutes} 分钟`;
  return `${minutes} 分钟 ${rest} 秒`;
}
