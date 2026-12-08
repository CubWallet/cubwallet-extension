/**
 * Whether a proposal still needs an approval this wallet can give.
 * Mirrors the proposals screen: the account is in required_active / required_owner
 * directly, or it sits in account_auths of a required multisig, or one of its
 * active keys is in that authority. Already-given approvals and the review period
 * do not count.
 */
export interface AuthoritySnap {
  weight_threshold: number;
  account_auths: [string, number][];
  key_auths: [string, number][];
}

export interface ProposalNeedInput {
  inReview: boolean;
  requiredActive: string[];
  requiredOwner: string[];
  availableActive: string[];
  availableOwner: string[];
  availableKeys: string[];
  /** Required account id -> its active/owner authority (used for account_auths and key_auths). */
  authorities: Record<string, { active?: AuthoritySnap; owner?: AuthoritySnap }>;
}

export interface WalletApprover {
  id: string;
  watchOnly?: boolean;
  hasOwnerKey?: boolean;
  /** Active public keys this wallet can sign with for the account. */
  activePubs: string[];
}

export type ApprovalGap = 'active' | 'owner' | 'key' | 'member';

function authsOf(a: AuthoritySnap | undefined, kind: 'account_auths' | 'key_auths'): [string, number][] {
  return a?.[kind] ?? [];
}

/** True when this one account can still add an approval the chain does not already have. */
export function walletCanStillApprove(p: ProposalNeedInput, w: WalletApprover): ApprovalGap | null {
  if (w.watchOnly || p.inReview) return null;
  const memberOf = (id: string, role: 'active' | 'owner') => authsOf(p.authorities[id]?.[role], 'account_auths').some(([a]) => a === w.id);
  const directActive = p.requiredActive.includes(w.id);
  const directOwner = p.requiredOwner.includes(w.id);
  const member = p.requiredActive.some((id) => memberOf(id, 'active')) || p.requiredOwner.some((id) => memberOf(id, 'owner'));
  if ((directActive || member) && !p.availableActive.includes(w.id)) return directActive ? 'active' : 'member';
  const keyIn = (id: string, role: 'active' | 'owner') => authsOf(p.authorities[id]?.[role], 'key_auths').map(([k]) => k).filter((k) => w.activePubs.includes(k));
  const keys = [...new Set([...p.requiredActive.flatMap((id) => keyIn(id, 'active')), ...p.requiredOwner.flatMap((id) => keyIn(id, 'owner'))])];
  if (keys.some((k) => !p.availableKeys.includes(k))) return 'key';
  if (directOwner && w.hasOwnerKey && !p.availableOwner.includes(w.id)) return 'owner';
  return null;
}

export function proposalNeedsApproval(p: ProposalNeedInput, wallet: WalletApprover[]): boolean {
  return wallet.some((w) => walletCanStillApprove(p, w) != null);
}

/** Proposal ids that at least one wallet account can still approve. Duplicates collapse. */
export function proposalsNeedingApproval<T extends { id: string }>(
  items: { proposal: T; need: ProposalNeedInput; account: WalletApprover }[],
): T[] {
  const out: T[] = [];
  const seen = new Set<string>();
  for (const row of items) {
    if (seen.has(row.proposal.id)) continue;
    if (!walletCanStillApprove(row.need, row.account)) continue;
    seen.add(row.proposal.id);
    out.push(row.proposal);
  }
  return out;
}
