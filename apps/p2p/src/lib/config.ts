/**
 * P2P 前端配置。
 * 订单、广告、聊天和额度走链下订单服务；链上只核对余额、展示保证金权限和转账。
 * 平台账户仍是展示保证金多签成员。仲裁默认使用单个账号 cwp2p-arbiter-1。
 */
import { ACCOUNT_RE, COMMITTEE_ACCOUNT } from './format';

export interface P2pConfig {
  apiBase: string;
  nodeUrl: string;
  platformAccount: string;
  platformName: string;
  arbiterAccount: string;
  arbiterName: string;
}

function env(name: keyof ImportMetaEnv, fallback: string): string {
  const value = typeof import.meta !== 'undefined' ? import.meta.env?.[name] : undefined;
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

export const p2pConfig: P2pConfig = {
  apiBase: env('VITE_P2P_API_BASE', '/api/v1').replace(/\/+$/, '') || '/api/v1',
  nodeUrl: env('VITE_P2P_NODE', 'https://api.bts.mobi'),
  platformAccount: '1.2.1865296',
  platformName: 'cwp2p-platform',
  arbiterAccount: ACCOUNT_RE.test(env('VITE_P2P_ARBITER', '1.2.1865299')) ? env('VITE_P2P_ARBITER', '1.2.1865299') : '1.2.1865299',
  arbiterName: 'cwp2p-arbiter-1',
};

export { COMMITTEE_ACCOUNT };

export function apiUrl(path: string, base = p2pConfig.apiBase): string {
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${base}${suffix}`;
}

export function streamUrl(token: string, base = p2pConfig.apiBase): string {
  const http = apiUrl('/stream', base);
  const absolute = /^https?:\/\//i.test(http)
    ? http
    : `${typeof location !== 'undefined' ? location.origin : 'http://127.0.0.1'}${http.startsWith('/') ? http : `/${http}`}`;
  const url = new URL(absolute);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('token', token);
  return url.toString();
}
