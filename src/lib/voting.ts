/**
 * account_update new_options for voting only: set a proxy or vote for
 * witnesses / committee. memo_key and other options must be preserved.
 * Owner / active / special authority must never be present.
 */
export const PROXY_TO_SELF = '1.2.5';

export type VoteKind = 'committee' | 'witness' | 'worker';

export function voteKind(voteId: string): VoteKind {
  const m = /^(\d+):\d+$/.exec(voteId);
  if (!m) throw new Error(`无效的 vote_id ${voteId}`);
  const t = Number(m[1]);
  if (t === 0) return 'committee';
  if (t === 1) return 'witness';
  if (t === 2) return 'worker';
  throw new Error(`不支持的投票类型 ${voteId}`);
}

export function isSelfVoting(votingAccount: string, accountId: string): boolean {
  return !votingAccount || votingAccount === accountId || votingAccount === PROXY_TO_SELF;
}

export interface AccountOptions {
  memo_key: string;
  voting_account: string;
  num_witness: number;
  num_committee: number;
  votes: string[];
  extensions?: unknown;
}

export interface NamedVote { voteId: string; name: string; kind: VoteKind }

/** Added and removed vote ids, named when the caller knows them. */
export function diffVotes(
  before: string[],
  after: string[],
  names: Record<string, { name: string; kind?: VoteKind }>,
): { added: NamedVote[]; removed: NamedVote[] } {
  const prev = new Set(before);
  const next = new Set(after);
  const row = (id: string): NamedVote => {
    let kind: VoteKind = 'worker';
    try { kind = names[id]?.kind ?? voteKind(id); } catch { kind = names[id]?.kind ?? 'worker'; }
    return { voteId: id, name: names[id]?.name || id, kind };
  };
  return {
    added: [...next].filter((id) => !prev.has(id)).map(row),
    removed: [...prev].filter((id) => !next.has(id)).map(row),
  };
}

export function countVotes(votes: string[]): { witness: number; committee: number; worker: number } {
  const out = { witness: 0, committee: 0, worker: 0 };
  for (const v of votes) out[voteKind(v)]++;
  return out;
}

/**
 * Build new_options from the current chain options + the user's voting intent.
 * Preserves memo_key and extensions. Drops worker votes unless they were already
 * present and the caller passed them through `votes`.
 */
export function buildVotingOptions(current: AccountOptions, next: {
  votingAccount: string;
  votes: string[];
}): AccountOptions {
  if (!current.memo_key) throw new Error('链上账户缺少 memo_key,无法安全地更新投票');
  if (!/^1\.2\.\d+$/.test(next.votingAccount)) throw new Error('投票代理账户 ID 无效');
  const seen = new Set<string>();
  const votes: string[] = [];
  for (const v of next.votes) {
    voteKind(v); // validate
    if (seen.has(v)) continue;
    seen.add(v);
    votes.push(v);
  }
  votes.sort((a, b) => {
    const [at, ai] = a.split(':').map(Number);
    const [bt, bi] = b.split(':').map(Number);
    return (at ?? 0) - (bt ?? 0) || (ai ?? 0) - (bi ?? 0);
  });
  const n = countVotes(votes);
  return {
    memo_key: current.memo_key,
    voting_account: next.votingAccount,
    num_witness: n.witness,
    num_committee: n.committee,
    votes,
    extensions: current.extensions ?? [],
  };
}

export function assertVotingOnlyUpdate(data: Record<string, unknown>, accountId: string, current: AccountOptions): void {
  if (data.owner) throw new Error('钱包内投票不得修改 owner 权限');
  if (data.active) throw new Error('钱包内投票不得修改 active 权限');
  const ext = data.extensions as { owner_special_authority?: unknown; active_special_authority?: unknown } | unknown[] | undefined;
  if (ext && !Array.isArray(ext) && (ext.owner_special_authority || ext.active_special_authority)) {
    throw new Error('钱包内投票不得设置特殊权限');
  }
  const opts = data.new_options as AccountOptions | undefined;
  if (!opts) throw new Error('投票更新必须包含 new_options');
  if (opts.memo_key !== current.memo_key) throw new Error('投票不得修改备注公钥');
  const want = buildVotingOptions(current, { votingAccount: String(opts.voting_account), votes: [...(opts.votes ?? [])] });
  if (opts.voting_account !== want.voting_account) throw new Error('投票代理无效');
  if (Number(opts.num_witness) !== want.num_witness || Number(opts.num_committee) !== want.num_committee) {
    throw new Error('见证人/理事会投票数量须与选票一致');
  }
  const a = [...(opts.votes ?? [])].slice().sort().join(',');
  const b = want.votes.slice().sort().join(',');
  if (a !== b) throw new Error('投票列表无效');
  if (String(data.account) !== accountId) throw new Error('操作账户必须是当前钱包账户');
}

/** Core + locked ticket voting value, in satoshis of BTS. */
export function votingPowerFromStats(st: {
  core_in_balance?: string | number;
  total_core_in_orders?: string | number;
  total_pob_value?: string | number;
  total_pol_value?: string | number;
  total_core_pob?: string | number;
  total_core_pol?: string | number;
  vp_active?: string | number;
  is_voting?: boolean;
}): { balance: bigint; inOrders: bigint; tickets: bigint; total: bigint; vpActive: bigint | null } {
  const n = (v: string | number | undefined) => {
    try { return BigInt(String(v ?? 0)); } catch { return 0n; }
  };
  const balance = n(st.core_in_balance);
  const inOrders = n(st.total_core_in_orders);
  const tickets = n(st.total_pob_value) + n(st.total_pol_value)
    || (n(st.total_core_pob) + n(st.total_core_pol));
  const total = balance + inOrders + tickets;
  const vpActive = st.is_voting ? n(st.vp_active) : null;
  return { balance, inOrders, tickets, total, vpActive };
}
