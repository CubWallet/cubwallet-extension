/**
 * 订单服务 WebSocket。断开后指数退避重连；连不上时由页面降级为定时刷新。
 */
import { streamUrl } from './config';
import type { StreamEvent } from './types';

export interface StreamHandle {
  close: () => void;
  connected: () => boolean;
}

export function parseStreamEvent(raw: string): StreamEvent | null {
  try {
    const body = JSON.parse(raw) as StreamEvent;
    if (!body || typeof body !== 'object' || typeof (body as { type?: unknown }).type !== 'string') return null;
    return body;
  } catch {
    return null;
  }
}

export function nextBackoff(attempt: number, baseMs = 1000, maxMs = 15000): number {
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
  return exp;
}

export function connectStream(token: string, onEvent: (event: StreamEvent) => void, onStatus?: (connected: boolean) => void): StreamHandle {
  let closed = false;
  let attempt = 0;
  let socket: WebSocket | null = null;
  let timer = 0;
  let live = false;

  const setLive = (value: boolean) => {
    live = value;
    onStatus?.(value);
  };

  const open = () => {
    if (closed) return;
    try {
      socket = new WebSocket(streamUrl(token));
    } catch {
      schedule();
      return;
    }
    socket.addEventListener('open', () => { attempt = 0; setLive(true); });
    socket.addEventListener('message', (ev) => {
      const event = parseStreamEvent(String(ev.data));
      if (event) onEvent(event);
    });
    socket.addEventListener('close', () => { setLive(false); schedule(); });
    socket.addEventListener('error', () => { socket?.close(); });
  };

  const schedule = () => {
    if (closed) return;
    const wait = nextBackoff(attempt);
    attempt += 1;
    timer = window.setTimeout(open, wait);
  };

  open();
  return {
    close: () => {
      closed = true;
      window.clearTimeout(timer);
      socket?.close();
      setLive(false);
    },
    connected: () => live,
  };
}
