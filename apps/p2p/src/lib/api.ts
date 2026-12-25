/**
 * 链下订单服务 REST 客户端。路径与后端契约一致，基址默认 /api/v1。
 */
import { apiUrl } from './config';
import { loadSession } from './auth';
import type {
  Ad, ChatMessage, DepositAddress, MerchantBalance, Order, UnsignedTx, WithdrawalDraft, ActionProof,
} from './types';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}, fetchFn: typeof fetch = fetch): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('content-type') && init.body) headers.set('content-type', 'application/json');
  const session = loadSession();
  if (session?.token) headers.set('authorization', `Bearer ${session.token}`);
  const res = await fetchFn(apiUrl(path), { ...init, headers });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const body = await res.json() as { error?: string; message?: string };
      message = body.error || body.message || message;
    } catch { /* 保持默认 */ }
    throw new ApiError(res.status, message);
  }
  if (res.status === 204) return undefined as T;
  return await res.json() as T;
}

function unwrapList<T>(body: unknown, key: string): T[] {
  if (Array.isArray(body)) return body as T[];
  if (body && typeof body === 'object' && Array.isArray((body as Record<string, unknown>)[key])) {
    return (body as Record<string, T[]>)[key] ?? [];
  }
  return [];
}

export async function listAds(query: { side?: string; pay?: string; amount?: string; merchant?: string } = {}, fetchFn: typeof fetch = fetch): Promise<Ad[]> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
  const suffix = params.size ? `?${params}` : '';
  return unwrapList<Ad>(await request(`/ads${suffix}`, {}, fetchFn), 'ads');
}

export async function saveMerchantAd(ad: Record<string, unknown>, fetchFn: typeof fetch = fetch): Promise<Ad> {
  return request<Ad>('/merchant/ads', { method: 'POST', body: JSON.stringify(ad) }, fetchFn);
}

export async function listMerchantAds(fetchFn: typeof fetch = fetch): Promise<Ad[]> {
  try {
    return unwrapList<Ad>(await request('/merchant/ads', {}, fetchFn), 'ads');
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 405)) return listAds({}, fetchFn);
    throw e;
  }
}

export async function createOrder(input: { ad_id: string; amount: string; pay_method: string; proof?: ActionProof }, fetchFn: typeof fetch = fetch): Promise<Order> {
  return unwrapOrder(await request('/orders', { method: 'POST', body: JSON.stringify(input) }, fetchFn));
}

export async function listOrders(fetchFn: typeof fetch = fetch): Promise<Order[]> {
  return unwrapList<Order>(await request('/orders', {}, fetchFn), 'orders');
}

export async function getOrder(id: string, fetchFn: typeof fetch = fetch): Promise<Order> {
  return unwrapOrder(await request(`/orders/${encodeURIComponent(id)}`, {}, fetchFn));
}

export async function postOrderAction(id: string, action: string, body: Record<string, unknown> = {}, fetchFn: typeof fetch = fetch): Promise<Order> {
  return unwrapOrder(await request(`/orders/${encodeURIComponent(id)}/${action}`, { method: 'POST', body: JSON.stringify(body) }, fetchFn));
}

function unwrapOrder(body: unknown): Order {
  if (body && typeof body === 'object' && 'order' in body && (body as { order?: Order }).order) {
    return (body as { order: Order }).order;
  }
  return body as Order;
}

export async function listMessages(orderId: string, fetchFn: typeof fetch = fetch): Promise<ChatMessage[]> {
  return unwrapList<ChatMessage>(await request(`/orders/${encodeURIComponent(orderId)}/messages`, {}, fetchFn), 'messages');
}

export async function sendMessage(orderId: string, text: string, fetchFn: typeof fetch = fetch): Promise<ChatMessage> {
  return request<ChatMessage>(`/orders/${encodeURIComponent(orderId)}/messages`, { method: 'POST', body: JSON.stringify({ text }) }, fetchFn);
}

export async function getMerchantBalance(fetchFn: typeof fetch = fetch): Promise<MerchantBalance> {
  return request<MerchantBalance>('/merchant/balance', {}, fetchFn);
}

export async function getDepositAddress(fetchFn: typeof fetch = fetch): Promise<DepositAddress> {
  return request<DepositAddress>('/merchant/deposit-address', {}, fetchFn);
}

export async function requestWithdrawal(amount: string, asset: string, fetchFn: typeof fetch = fetch): Promise<WithdrawalDraft> {
  return request<WithdrawalDraft>('/merchant/withdrawals', { method: 'POST', body: JSON.stringify({ amount, asset }) }, fetchFn);
}

export async function submitWithdrawal(input: { id?: string; amount: string; asset: string; signed_transaction: UnsignedTx; proof?: ActionProof }, fetchFn: typeof fetch = fetch): Promise<WithdrawalDraft> {
  return request<WithdrawalDraft>('/merchant/withdrawals', { method: 'POST', body: JSON.stringify(input) }, fetchFn);
}

export async function releaseOrder(id: string, signed: UnsignedTx, proof?: ActionProof, fetchFn: typeof fetch = fetch): Promise<Order> {
  return postOrderAction(id, 'release', { signed_transaction: signed, proof }, fetchFn);
}

export async function ruleOrder(id: string, decision: 'release' | 'refund', signed: UnsignedTx, proof?: ActionProof, fetchFn: typeof fetch = fetch): Promise<Order> {
  return postOrderAction(id, 'ruling', { decision, signed_transaction: signed, proof }, fetchFn);
}
