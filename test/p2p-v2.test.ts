import { describe, expect, it } from 'vitest';
import { apiUrl, p2pConfig, streamUrl } from '../apps/p2p/src/lib/config';
import { actionMessage, loginMessage } from '../apps/p2p/src/lib/auth';
import { cnyLimit, fiatCents, formatUsdAmount, parseAmountFilter, usdToUnits } from '../apps/p2p/src/lib/format';
import { confirmTimeoutHint, merchantShouldPayFiat, normalizeStatus, statusLabel } from '../apps/p2p/src/lib/labels';
import { adMatchesFilters, isDisplayAuthority, isTradeAuthority, sortAds } from '../apps/p2p/src/lib/listing';
import { nextBackoff, parseStreamEvent } from '../apps/p2p/src/lib/stream';
import { assertReleaseTx, refundTarget, releaseTarget, transferOp } from '../apps/p2p/src/lib/transfer';
import { parseHash } from '../apps/p2p/src/lib/router';
import { openText, sealText } from '../apps/p2p/src/lib/payinfo';
import type { Ad, Order } from '../apps/p2p/src/lib/types';

const MERCHANT = '1.2.100';
const PLATFORM = '1.2.1865296';
const ARBITER = '1.2.1865299';
const COMMITTEE = '1.2.0';
const BUYER = '1.2.200';
const SELLER = '1.2.201';
const TRADE = '1.2.300';

function sampleAd(over: Partial<Ad> = {}): Ad {
  return {
    id: 'ad-1', merchant: MERCHANT, side: 'sell', asset: '1.3.121', fiat: 'CNY', price: '7.20',
    min: '100000', max: '50000000', total: '100000000', remaining: '80000000',
    pay: ['alipay', 'wechat'], pay_secs: 3600, status: 'open',
    deposit_account: '1.2.400', trade_account: TRADE, updated_at: 10, trades: 3, completion_rate: 0.9,
    ...over,
  };
}

function sampleOrder(over: Partial<Order> = {}): Order {
  return {
    id: 'ord-1', ad_id: 'ad-1', side: 'sell', merchant: MERCHANT, buyer: BUYER, seller: MERCHANT, user: BUYER,
    amount: '1000000', asset: '1.3.121', price: '7.20', fiat_amount: '720.00', pay_method: 'alipay',
    status: 'pending_pay', trade_account: TRADE, memo: 'ord-1', created_at: 100, updated_at: 100,
    ...over,
  };
}

describe('P2P v2 配置与登录文本', () => {
  it('默认 API 基址是 /api/v1，并能拼出 stream 地址', () => {
    expect(p2pConfig.apiBase).toBe('/api/v1');
    expect(apiUrl('/ads')).toBe('/api/v1/ads');
    expect(p2pConfig.arbiterName).toBe('cwp2p-arbiter-1');
    expect(streamUrl('tok')).toContain('/api/v1/stream');
    expect(streamUrl('tok')).toContain('token=tok');
  });

  it('登录和动作签名文本包含域名、账号、订单号和金额', () => {
    const login = loginMessage({ domain: 'cubwallet.github.io', account: BUYER, challenge: 'abc', expiresAt: '2026-12-25T12:00:00' });
    expect(login).toContain('domain: cubwallet.github.io');
    expect(login).toContain(`account: ${BUYER}`);
    expect(login).toContain('nonce: abc');
    const action = actionMessage({ action: 'paid', orderId: 'ord-1', amount: '1000000', account: BUYER });
    expect(action).toContain('action: paid');
    expect(action).toContain('order: ord-1');
    expect(action).toContain('amount: 1000000');
  });
});

describe('广告筛选与权限', () => {
  it('出售广告按价格从低到高，收购广告按价格从高到低', () => {
    const cheap = sampleAd({ id: 'a', price: '7.10', updated_at: 20 });
    const dear = sampleAd({ id: 'b', price: '7.30', updated_at: 10 });
    expect(sortAds([dear, cheap], 'sell').map((ad) => ad.id)).toEqual(['a', 'b']);
    expect(sortAds([cheap, dear], 'buy').map((ad) => ad.id)).toEqual(['b', 'a']);
  });

  it('金额筛选按法币分，支付方式必须命中', () => {
    const ad = sampleAd();
    expect(adMatchesFilters(ad, { pay: 'alipay' })).toBe(true);
    expect(adMatchesFilters(ad, { pay: 'bank' })).toBe(false);
    expect(adMatchesFilters(ad, { amountCents: 7200n })).toBe(true);
    expect(adMatchesFilters(ad, { amountCents: 1n })).toBe(false);
  });

  it('展示保证金仍是商家、平台、委员会 2-of-3；交易多签换成单个仲裁账号', () => {
    const deposit = { weight_threshold: 2, account_auths: [[MERCHANT, 1], [PLATFORM, 1], [COMMITTEE, 1]] as [string, number][] };
    const trade = { weight_threshold: 2, account_auths: [[MERCHANT, 1], [PLATFORM, 1], [ARBITER, 1]] as [string, number][] };
    expect(isDisplayAuthority(deposit, MERCHANT, PLATFORM)).toBe(true);
    expect(isDisplayAuthority(trade, MERCHANT, PLATFORM)).toBe(false);
    expect(isTradeAuthority(trade, MERCHANT, PLATFORM, ARBITER)).toBe(true);
    expect(isTradeAuthority(deposit, MERCHANT, PLATFORM, ARBITER)).toBe(false);
  });
});

describe('订单状态与卖币保护', () => {
  it('状态别名归一，卖币未不可逆时不通知商家打款', () => {
    expect(normalizeStatus('waiting_irreversible')).toBe('pending_chain');
    expect(statusLabel('pending_chain')[0]).toBe('等待链上不可逆块确认');
    const waiting = sampleOrder({ side: 'buy', status: 'pending_chain', seller: SELLER, buyer: MERCHANT, chain: { irreversible: false } });
    expect(merchantShouldPayFiat(waiting)).toBe(false);
    const ready = sampleOrder({ side: 'buy', status: 'pending_fiat', seller: SELLER, buyer: MERCHANT, chain: { irreversible: true } });
    expect(merchantShouldPayFiat(ready)).toBe(true);
  });

  it('卖家确认收款超时只提示申诉，不会把状态改成已完成', () => {
    const order = sampleOrder({ side: 'buy', status: 'pending_confirm', deadlines: { confirm: 50 } });
    expect(confirmTimeoutHint(order, 51)).toBe(true);
    expect(normalizeStatus(order.status)).toBe('pending_confirm');
    expect(confirmTimeoutHint(order, 40)).toBe(false);
  });
});

describe('放币与退币交易', () => {
  it('买币放币目标是交易多签转到买家，memo 为订单号', () => {
    const order = sampleOrder();
    expect(releaseTarget(order)).toEqual({ from: TRADE, to: BUYER, amount: '1000000', asset: '1.3.121', memo: 'ord-1' });
    const tx = {
      ref_block_num: 1, ref_block_prefix: 2, expiration: '2026-12-25T12:00:00', extensions: [], signatures: [],
      operations: [transferOp(TRADE, BUYER, '1000000', '1.3.121', 'ord-1')],
    };
    expect(() => assertReleaseTx(tx, order)).not.toThrow();
    tx.operations = [transferOp(TRADE, SELLER, '1000000', '1.3.121', 'ord-1')];
    expect(() => assertReleaseTx(tx, order)).toThrow(/不一致/);
  });

  it('卖币退款退回卖家，买币取消退回商家库存方向', () => {
    expect(refundTarget(sampleOrder({ side: 'buy', seller: SELLER, buyer: MERCHANT })).to).toBe(SELLER);
    expect(refundTarget(sampleOrder({ side: 'sell' })).to).toBe(MERCHANT);
  });
});

describe('金额、路由、推送和聊天加密', () => {
  it('USD 最小单位与法币向上取整', () => {
    expect(usdToUnits('10.5')).toBe('105000');
    expect(formatUsdAmount('105000')).toBe('10.50');
    expect(cnyLimit('1000000', '7.20')).toBe('720.00');
    expect(fiatCents(1n, '7.20')).toBe(1n);
    expect(parseAmountFilter('12.3')).toBe(1230n);
  });

  it('哈希路由保持订单和商家主页', () => {
    expect(parseHash('#/order/ord-1')).toEqual({ page: 'order', id: 'ord-1' });
    expect(parseHash('#/m/1.2.100')).toEqual({ page: 'shop', id: '1.2.100' });
    expect(parseHash('#/merchant')).toEqual({ page: 'merchant' });
  });

  it('WebSocket 消息可解析，重连间隔指数增加且封顶', () => {
    expect(parseStreamEvent('{"type":"order","order":{"id":"ord-1"}}')?.type).toBe('order');
    expect(parseStreamEvent('nope')).toBeNull();
    expect(nextBackoff(0)).toBe(1000);
    expect(nextBackoff(3)).toBe(8000);
    expect(nextBackoff(8)).toBe(15000);
  });

  it('聊天密文可往返', async () => {
    const key = crypto.getRandomValues(new Uint8Array(32));
    const sealed = await sealText(key, 'chat\nhello');
    expect(await openText(key, sealed.nonce, sealed.cipher)).toBe('chat\nhello');
  });
});
