/**
 * Badge text and notification decisions for proposal approvals and debt positions.
 * Pure: the background persists `seen` / `levels` and only notifies what this returns.
 */
import type { RatioLevel } from './smartcoin';

export interface AlertMemory {
  seenProposalIds: string[];
  /** `${network}:${callOrderId}` -> last level we already told the user about. */
  callLevels: Record<string, RatioLevel>;
}

export const EMPTY_ALERT_MEMORY: AlertMemory = { seenProposalIds: [], callLevels: {} };

const SEEN_CAP = 400;

export interface ProposalNotice { id: string; accountName: string }
export interface CallNotice {
  key: string;
  id: string;
  symbol: string;
  level: RatioLevel;
  crText: string;
  callPriceText: string;
  accountName: string;
}

export interface AlertPlanInput {
  proposalAlerts: boolean;
  callOrderAlerts: boolean;
  proposals: { id: string; accountName: string }[];
  positions: { id: string; network: string; symbol: string; level: RatioLevel; crText: string; callPriceText: string; accountName: string }[];
  memory: AlertMemory;
}

export interface AlertPlan {
  memory: AlertMemory;
  proposalNotices: ProposalNotice[];
  callNotices: CallNotice[];
  proposalCount: number;
  dangerCount: number;
  nearCount: number;
}

export function planAlerts(input: AlertPlanInput): AlertPlan {
  const seen = new Set(input.memory.seenProposalIds.filter((id) => /^1\.10\.\d+$/.test(id)));
  const proposalNotices: ProposalNotice[] = [];
  const ids = [...new Set(input.proposals.map((p) => p.id))];
  if (input.proposalAlerts) {
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const row = input.proposals.find((p) => p.id === id);
      proposalNotices.push({ id, accountName: row?.accountName ?? '' });
    }
  }
  const levels = { ...input.memory.callLevels };
  const callNotices: CallNotice[] = [];
  for (const pos of input.positions) {
    const key = `${pos.network}:${pos.id}`;
    const prev = levels[key];
    if (input.callOrderAlerts && prev !== pos.level && (pos.level === 'near' || pos.level === 'danger')) {
      callNotices.push({
        key, id: pos.id, symbol: pos.symbol, level: pos.level,
        crText: pos.crText, callPriceText: pos.callPriceText, accountName: pos.accountName,
      });
    }
    levels[key] = pos.level;
  }
  // Drop levels for positions that disappeared so a later re-open can notify again.
  const live = new Set(input.positions.map((p) => `${p.network}:${p.id}`));
  for (const k of Object.keys(levels)) if (!live.has(k)) delete levels[k];
  const seenProposalIds = [...seen].slice(-SEEN_CAP);
  let dangerCount = 0;
  let nearCount = 0;
  if (input.callOrderAlerts) {
    for (const p of input.positions) {
      if (p.level === 'danger') dangerCount++;
      else if (p.level === 'near') nearCount++;
    }
  }
  return {
    memory: { seenProposalIds, callLevels: levels },
    proposalNotices: input.proposalAlerts ? proposalNotices : [],
    callNotices: input.callOrderAlerts ? callNotices : [],
    proposalCount: input.proposalAlerts ? ids.length : 0,
    dangerCount,
    nearCount,
  };
}

/** At most `max` individual notices; the rest become one extra count so we do not spam. */
export function capNotices<T>(items: T[], max = 4): { shown: T[]; extra: number } {
  if (items.length <= max) return { shown: items, extra: 0 };
  return { shown: items.slice(0, max), extra: items.length - max };
}

export function badgeForAlerts(proposalCount: number, dangerCount: number, nearCount: number): { text: string; color: string } {
  const total = Math.max(0, proposalCount) + Math.max(0, dangerCount) + Math.max(0, nearCount);
  if (total <= 0) return { text: '', color: '#5c6b7a' };
  const text = total > 99 ? '99+' : String(total);
  if (dangerCount > 0) return { text, color: '#c0392b' };
  if (nearCount > 0) return { text, color: '#d68910' };
  return { text, color: '#2471a3' };
}

export interface AccountAlertSlice {
  accountId: string;
  accountName: string;
  proposals: { id: string; accountId: string; accountName: string }[];
  positions: { id: string; level: RatioLevel }[];
}

export interface SliceUpdate {
  accountId: string;
  accountName: string;
  proposalsOk: boolean;
  positionsOk: boolean;
  proposals: AccountAlertSlice['proposals'];
  positions: AccountAlertSlice['positions'];
}

/** Keep the previous slice for an account whose node call failed. */
export function mergeAccountSlices(previous: AccountAlertSlice[] | undefined, updates: SliceUpdate[]): AccountAlertSlice[] {
  const prev = new Map((previous ?? []).map((s) => [s.accountId, s]));
  return updates.map((u) => {
    const old = prev.get(u.accountId);
    return {
      accountId: u.accountId,
      accountName: u.accountName || old?.accountName || u.accountId,
      proposals: u.proposalsOk ? u.proposals : (old?.proposals ?? []),
      positions: u.positionsOk ? u.positions : (old?.positions ?? []),
    };
  });
}

export function normalizeAlertMemory(stored: unknown): AlertMemory {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Partial<AlertMemory>;
  const seen = Array.isArray(s.seenProposalIds) ? s.seenProposalIds.filter((id) => typeof id === 'string' && /^1\.10\.\d+$/.test(id)).slice(-SEEN_CAP) : [];
  const callLevels: Record<string, RatioLevel> = {};
  if (s.callLevels && typeof s.callLevels === 'object') {
    for (const [k, v] of Object.entries(s.callLevels)) {
      if ((v === 'ok' || v === 'near' || v === 'danger' || v === 'nofeed') && /^[a-z]+:1\.8\.\d+$/.test(k)) callLevels[k] = v;
    }
  }
  return { seenProposalIds: seen, callLevels };
}
