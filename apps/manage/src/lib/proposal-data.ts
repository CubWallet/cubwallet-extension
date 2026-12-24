import { collectIds, describeOperation } from '../../../../src/lib/describe';
import { OPS_BY_ID, type Operation } from '../../../../src/lib/ops';
import type { NetworkId } from '../../../../src/lib/networks';
import { chain } from './chain';
import { accountsById, assetsById } from './data';
import { mapPool } from './valuation';
import {
  classifyClosedProposal, classifyOpenProposal, innerOpsLookExecuted,
  type ProposalFailReason, type ProposalListStatus,
} from './proposal-status';
import {
  groupClosedProposalHints, loadProposalHistoryEvents, lookupTrxOps, type ClosedProposalHint,
} from './proposal-history';

export const PROPOSAL_REF_LIMIT = 40;
export const PROPOSAL_FETCH_CONCURRENCY = 6;

export interface ManageProposal {
  id: string;
  proposer: string;
  proposerName: string;
  expiration: string;
  reviewPeriodTime?: string;
  inReview: boolean;
  ops: Array<{ name: string; label: string; labelEn: string; summaryZh: string; summaryEn: string; risk: string }>;
  requiredActive: string[];
  requiredOwner: string[];
  availableActive: string[];
  availableOwner: string[];
  availableKeys: string[];
  names: Record<string, string>;
  approvedActive: boolean;
  approvedOwner: boolean;
  canApproveActive: boolean;
  canApproveOwner: boolean;
  canDelete: boolean;
  canDeleteOwner: boolean;
  status: Array<{ accountId: string; role: 'active' | 'owner'; satisfied: boolean }>;
  open: boolean;
  listStatus: ProposalListStatus;
  failReason?: ProposalFailReason;
}

function chainTimeMs(chainTime: string): number {
  const raw = String(chainTime ?? '').trim();
  const ms = Date.parse(/Z$|[+-]\d\d:?\d\d$/.test(raw) ? raw : raw + 'Z');
  return Number.isFinite(ms) ? ms : Date.now();
}

export async function loadProposalParams(): Promise<{ maxLifetime: number; committeeReview: number; headTime: string }> {
  const [gp, dgp] = await Promise.all([
    chain.db<Record<string, unknown>>('get_global_properties'),
    chain.db<Record<string, unknown>>('get_dynamic_global_properties'),
  ]);
  const params = (gp?.parameters ?? {}) as Record<string, unknown>;
  return {
    maxLifetime: Number(params.maximum_proposal_lifetime ?? 28 * 86400),
    committeeReview: Number(params.committee_proposal_review_period ?? 3600),
    headTime: String(dgp?.time ?? ''),
  };
}

export async function countOpenProposals(accountId: string): Promise<number> {
  const related = new Set<string>([accountId]);
  try {
    const refs = await chain.db<string[]>('get_account_references', accountId);
    for (const id of (refs ?? []).slice(0, PROPOSAL_REF_LIMIT)) related.add(String(id));
  } catch { /* optional */ }
  const byId = new Set<string>();
  await mapPool([...related], PROPOSAL_FETCH_CONCURRENCY, async (id) => {
    try {
      for (const p of await chain.db<Array<Record<string, unknown>>>('get_proposed_transactions', id)) {
        if (p?.id) byId.add(String(p.id));
      }
    } catch { /* keep counting the rest */ }
  });
  return byId.size;
}

export async function loadProposals(accountId: string): Promise<{ items: ManageProposal[]; error?: string }> {
  const related = new Set<string>([accountId]);
  try {
    const refs = await chain.db<string[]>('get_account_references', accountId);
    for (const id of (refs ?? []).slice(0, PROPOSAL_REF_LIMIT)) related.add(String(id));
  } catch { /* optional */ }
  const byId = new Map<string, Record<string, unknown>>();
  let error: string | undefined;
  await mapPool([...related], PROPOSAL_FETCH_CONCURRENCY, async (id) => {
    try {
      for (const p of await chain.db<Array<Record<string, unknown>>>('get_proposed_transactions', id)) {
        if (p?.id) byId.set(String(p.id), p);
      }
    } catch (e) {
      error = (e as Error).message;
    }
  });
  const props = [...byId.values()].sort((a, b) => Number(String(b.id).split('.')[2]) - Number(String(a.id).split('.')[2]));
  if (!props.length) return { items: [], error: related.size && error ? error : undefined };
  const dgp = await chain.db<Record<string, unknown>>('get_dynamic_global_properties');
  const head = chainTimeMs(String(dgp?.time ?? ''));
  const reqIds = [...new Set(props.flatMap((p) => [...((p.required_active_approvals as string[]) ?? []), ...((p.required_owner_approvals as string[]) ?? [])]))];
  const reqObjs = reqIds.length ? await chain.db<Array<Record<string, unknown> | null>>('get_objects', reqIds) : [];
  const reqMap = new Map(reqIds.map((id, i) => [id, reqObjs[i]]));
  const ids = collectIds({ operations: props.flatMap((p) => ((p.proposed_transaction as { operations?: unknown[] } | undefined)?.operations ?? [])) });
  const accIds = [...new Set([
    ...ids.accounts,
    ...props.flatMap((p) => [
      String(p.proposer ?? ''),
      ...((p.required_active_approvals as string[]) ?? []),
      ...((p.required_owner_approvals as string[]) ?? []),
      ...((p.available_active_approvals as string[]) ?? []),
      ...((p.available_owner_approvals as string[]) ?? []),
    ]),
    ...reqObjs.flatMap((o) => [...(((o?.active as { account_auths?: [string, number][] } | undefined)?.account_auths) ?? []), ...(((o?.owner as { account_auths?: [string, number][] } | undefined)?.account_auths) ?? [])].map(([id]) => id)),
  ])].filter(Boolean);
  const accounts = await accountsById(accIds);
  const assets = await assetsById(ids.assets);
  const names: Record<string, string> = {};
  for (const [id, a] of Object.entries(accounts)) names[id] = a.name;
  const assetMap: Record<string, { symbol: string; precision: number }> = {};
  for (const [id, a] of Object.entries(assets)) assetMap[id] = { symbol: a.symbol, precision: a.precision };

  const items: ManageProposal[] = props.map((p) => {
    const rA = (p.required_active_approvals as string[]) ?? [];
    const rO = (p.required_owner_approvals as string[]) ?? [];
    const aA = (p.available_active_approvals as string[]) ?? [];
    const aO = (p.available_owner_approvals as string[]) ?? [];
    const aK = (p.available_key_approvals as string[]) ?? [];
    const opsRaw = ((p.proposed_transaction as { operations?: Operation[] } | undefined)?.operations ?? []) as Operation[];
    const ops = opsRaw.map((o, i) => {
      const name = OPS_BY_ID.get(o[0])?.name ?? `op_${o[0]}`;
      let summaryZh = '', summaryEn = '', label = name, labelEn = name, risk = 'normal';
      try {
        const zh = describeOperation(o, i, { accounts: names, assets: assetMap, myAccounts: [accountId], lang: 'zh' });
        summaryZh = zh.summary; label = zh.label; risk = zh.risk;
      } catch { /* keep */ }
      try {
        const en = describeOperation(o, i, { accounts: names, assets: assetMap, myAccounts: [accountId], lang: 'en' });
        summaryEn = en.summary; labelEn = en.label;
      } catch { summaryEn = summaryZh; }
      return { name, label, labelEn, summaryZh, summaryEn: summaryEn || summaryZh, risk };
    });
    const memberOf = (R: string, role: 'active' | 'owner') => (((reqMap.get(R)?.[role] as { account_auths?: [string, number][] } | undefined)?.account_auths) ?? []).some(([id]) => id === accountId);
    const member = rA.some((R) => memberOf(R, 'active')) || rO.some((R) => memberOf(R, 'owner'));
    const satisfied = (R: string, role: 'active' | 'owner') => {
      if (aO.includes(R) || (role === 'active' && aA.includes(R))) return true;
      const au = reqMap.get(R)?.[role] as { key_auths?: [string, number][]; account_auths?: [string, number][]; weight_threshold?: number } | undefined;
      if (!au) return false;
      let w = 0;
      for (const [k, wt] of au.key_auths ?? []) if (aK.includes(k)) w += Number(wt);
      for (const [id, wt] of au.account_auths ?? []) if (aA.includes(id) || aO.includes(id)) w += Number(wt);
      return w >= Number(au.weight_threshold ?? 1);
    };
    const reviewMs = p.review_period_time ? chainTimeMs(String(p.review_period_time)) : null;
    return {
      id: String(p.id),
      proposer: String(p.proposer ?? ''),
      proposerName: names[String(p.proposer ?? '')] ?? String(p.proposer ?? ''),
      expiration: String(p.expiration_time ?? ''),
      reviewPeriodTime: p.review_period_time ? String(p.review_period_time) : undefined,
      inReview: reviewMs != null && head >= reviewMs,
      ops,
      requiredActive: rA,
      requiredOwner: rO,
      availableActive: aA,
      availableOwner: aO,
      availableKeys: aK,
      names,
      approvedActive: aA.includes(accountId),
      approvedOwner: aO.includes(accountId),
      canApproveActive: rA.includes(accountId) || member,
      canApproveOwner: rO.includes(accountId),
      canDelete: rA.includes(accountId),
      canDeleteOwner: !rA.includes(accountId) && rO.includes(accountId),
      status: [
        ...rA.map((R) => ({ accountId: R, role: 'active' as const, satisfied: satisfied(R, 'active') })),
        ...rO.map((R) => ({ accountId: R, role: 'owner' as const, satisfied: satisfied(R, 'owner') })),
      ],
      open: true,
      listStatus: 'pending',
    };
  });
  for (const item of items) item.listStatus = classifyOpenProposal(item);
  return { items, error };
}

function describeOps(
  opsRaw: Operation[],
  accountId: string,
  names: Record<string, string>,
  assetMap: Record<string, { symbol: string; precision: number }>,
): ManageProposal['ops'] {
  return opsRaw.map((o, i) => {
    const name = OPS_BY_ID.get(o[0])?.name ?? `op_${o[0]}`;
    let summaryZh = '', summaryEn = '', label = name, labelEn = name, risk = 'normal';
    try {
      const zh = describeOperation(o, i, { accounts: names, assets: assetMap, myAccounts: [accountId], lang: 'zh' });
      summaryZh = zh.summary; label = zh.label; risk = zh.risk;
    } catch { /* keep */ }
    try {
      const en = describeOperation(o, i, { accounts: names, assets: assetMap, myAccounts: [accountId], lang: 'en' });
      summaryEn = en.summary; labelEn = en.label;
    } catch { summaryEn = summaryZh; }
    return { name, label, labelEn, summaryZh, summaryEn: summaryEn || summaryZh, risk };
  });
}

async function relatedAccountIds(accountId: string): Promise<string[]> {
  const related = new Set<string>([accountId]);
  try {
    const refs = await chain.db<string[]>('get_account_references', accountId);
    for (const id of (refs ?? []).slice(0, PROPOSAL_REF_LIMIT)) related.add(String(id));
  } catch { /* optional */ }
  return [...related];
}

async function closedStillPresent(ids: string[]): Promise<Set<string>> {
  const present = new Set<string>();
  if (!ids.length) return present;
  try {
    const objs = await chain.db<Array<Record<string, unknown> | null>>('get_objects', ids);
    ids.forEach((id, i) => { if (objs?.[i]?.id) present.add(id); });
  } catch { /* treat as gone */ }
  return present;
}

async function executedHint(
  hint: ClosedProposalHint,
  network: NetworkId,
): Promise<boolean | null> {
  const trxId = hint.lastUpdate?.trxId;
  if (!trxId || !hint.innerOps.length) return null;
  const siblings = await lookupTrxOps({ network, trxId });
  if (!siblings.length) return null;
  return innerOpsLookExecuted(hint.innerOps, siblings);
}

function closedProposalRow(
  hint: ClosedProposalHint,
  accountId: string,
  names: Record<string, string>,
  assetMap: Record<string, { symbol: string; precision: number }>,
  classified: { status: 'failed' | 'success'; reason?: ProposalFailReason },
): ManageProposal {
  const proposer = hint.proposer ?? '';
  return {
    id: hint.id,
    proposer,
    proposerName: names[proposer] ?? proposer,
    expiration: hint.expiration ?? '',
    inReview: false,
    ops: describeOps(hint.innerOps, accountId, names, assetMap),
    requiredActive: [],
    requiredOwner: [],
    availableActive: [],
    availableOwner: [],
    availableKeys: [],
    names,
    approvedActive: false,
    approvedOwner: false,
    canApproveActive: false,
    canApproveOwner: false,
    canDelete: false,
    canDeleteOwner: false,
    status: [],
    open: false,
    listStatus: classified.status,
    failReason: classified.reason,
  };
}

/** Open proposals plus closed history. History failures never block the open list. */
export async function loadProposalBoard(accountId: string, network: NetworkId): Promise<{ items: ManageProposal[]; error?: string; historyNote?: string }> {
  const open = await loadProposals(accountId);
  const related = await relatedAccountIds(accountId);
  const history = await loadProposalHistoryEvents({ network, accountIds: related }).catch(() => ({ events: [], source: 'none' as const }));
  const hints = groupClosedProposalHints(history.events, open.items.map((p) => p.id));
  const present = await closedStillPresent(hints.map((h) => h.id));
  const closedHints = hints.filter((h) => !present.has(h.id) && (h.create || h.deleted));
  if (!closedHints.length) {
    return {
      items: open.items,
      error: open.error,
      historyNote: history.source === 'none' ? 'history-unavailable' : undefined,
    };
  }
  const dgp = await chain.db<Record<string, unknown>>('get_dynamic_global_properties').catch(() => null);
  const nowMs = chainTimeMs(String(dgp?.time ?? '')) || Date.now();
  const innerOps = closedHints.flatMap((h) => h.innerOps);
  const ids = collectIds({ operations: innerOps });
  const accIds = [...new Set([
    ...ids.accounts,
    ...closedHints.map((h) => h.proposer ?? ''),
  ])].filter(Boolean);
  const accounts = await accountsById(accIds).catch(() => ({} as Record<string, { id: string; name: string }>));
  const assets = await assetsById(ids.assets).catch(() => ({} as Record<string, { id: string; symbol: string; precision: number }>));
  const names: Record<string, string> = { ...open.items[0]?.names };
  for (const [id, a] of Object.entries(accounts)) names[id] = a.name;
  const assetMap: Record<string, { symbol: string; precision: number }> = {};
  for (const [id, a] of Object.entries(assets)) assetMap[id] = { symbol: a.symbol, precision: a.precision };

  const closed: ManageProposal[] = [];
  for (const hint of closedHints) {
    const executed = hint.deleted ? false : await executedHint(hint, network);
    const classified = classifyClosedProposal({
      deleted: hint.deleted,
      expiration: hint.expiration,
      nowMs,
      executed: hint.deleted ? false : executed,
    });
    closed.push(closedProposalRow(hint, accountId, names, assetMap, classified));
  }
  const items = [...open.items, ...closed].sort((a, b) => Number(b.id.split('.')[2]) - Number(a.id.split('.')[2]));
  return {
    items,
    error: open.error,
    historyNote: history.source === 'none' ? 'history-unavailable' : undefined,
  };
}
