import type { OrderState } from './machine';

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
  expired: ['已过期', 'Expired'],
  nopay: ['未付款', 'Unpaid'],
  nopay_claim: ['未付款争议', 'Unpaid claim'],
  nopay_dispute: ['未付款争议结束', 'Unpaid claim closed'],
  nopay_refund: ['未付款已退回', 'Unpaid refund'],
};

export function formatRemain(secs: number | null): string {
  if (secs == null) return '—';
  if (secs <= 0) return '已到时';
  const hours = Math.floor(secs / 3600);
  const minutes = Math.floor((secs % 3600) / 60);
  const rest = secs % 60;
  if (hours > 0) return `${hours} 小时 ${minutes} 分钟`;
  return `${minutes} 分钟 ${rest} 秒`;
}
