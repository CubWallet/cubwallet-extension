/** Same cutoff as the Networks node list: under 400 ms is healthy. */
export const NODE_SLOW_MS = 400;

export type NodeHealth = 'ok' | 'slow' | 'down';

export function nodeHealth(
  connected: boolean,
  probe: { ok: boolean; latencyMs?: number } | null,
): NodeHealth {
  if (!connected) return 'down';
  if (!probe) return 'ok';
  if (!probe.ok) return 'down';
  if ((probe.latencyMs ?? 0) >= NODE_SLOW_MS) return 'slow';
  return 'ok';
}
