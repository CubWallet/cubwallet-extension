import type { Order, OrderStatus } from './types';

export const STATUS_LABEL: Record<OrderStatus, [string, string]> = {
  pending_accept: ['待接单', 'Waiting for merchant'],
  pending_pay: ['待付款', 'Waiting for payment'],
  paid: ['已付款待放币', 'Paid, waiting for release'],
  releasing: ['放币签名中', 'Release signing'],
  pending_chain: ['等待链上不可逆块确认', 'Waiting for irreversible block'],
  pending_fiat: ['待商家打款', 'Waiting for merchant payout'],
  pending_confirm: ['待卖家确认收款', 'Waiting for seller confirmation'],
  disputed: ['申诉中', 'In dispute'],
  ruling: ['裁决执行中', 'Ruling in progress'],
  completed: ['已完成', 'Completed'],
  refunded: ['已退回', 'Refunded'],
  cancelled: ['已取消', 'Cancelled'],
};

const ALIAS: Record<string, OrderStatus> = {
  pending_accept: 'pending_accept',
  waiting_accept: 'pending_accept',
  ordered: 'pending_accept',
  pending_pay: 'pending_pay',
  waiting_pay: 'pending_pay',
  paid: 'paid',
  releasing: 'releasing',
  pending_chain: 'pending_chain',
  waiting_irreversible: 'pending_chain',
  pending_fiat: 'pending_fiat',
  waiting_fiat: 'pending_fiat',
  pending_confirm: 'pending_confirm',
  waiting_confirm: 'pending_confirm',
  disputed: 'disputed',
  dispute: 'disputed',
  ruling: 'ruling',
  completed: 'completed',
  done: 'completed',
  refunded: 'refunded',
  cancelled: 'cancelled',
  canceled: 'cancelled',
};

export function normalizeStatus(value: string | null | undefined): OrderStatus {
  if (!value) return 'pending_accept';
  return ALIAS[value] ?? (value in STATUS_LABEL ? value as OrderStatus : 'pending_accept');
}

export function statusLabel(status: string): [string, string] {
  return STATUS_LABEL[normalizeStatus(status)];
}

/** 用户卖币且入账已不可逆时，才提示商家打法币。 */
export function merchantShouldPayFiat(order: Order): boolean {
  return order.side === 'sell' && normalizeStatus(order.status) === 'pending_fiat' && order.chain?.irreversible === true;
}

/** 卖家确认收款超时后只能申诉，不能自动完成。 */
export function confirmTimeoutHint(order: Order, now: number): boolean {
  if (normalizeStatus(order.status) !== 'pending_confirm') return false;
  const deadline = order.deadlines?.confirm;
  return deadline != null && now > deadline;
}

export function fiatWords(viewer: string | null | undefined, buyer: string, seller: string): [string, string] {
  if (viewer && viewer === buyer) return ['应付 CNY', 'You pay CNY'];
  if (viewer && viewer === seller) return ['应收 CNY', 'You receive CNY'];
  return ['金额', 'Fiat'];
}

export function isTerminal(status: string): boolean {
  const value = normalizeStatus(status);
  return value === 'completed' || value === 'refunded' || value === 'cancelled';
}
