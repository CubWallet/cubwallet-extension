import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { TICKET_TYPES } from '../../../../src/lib/defi-ops';
import { diffVotes, isSelfVoting, type VoteKind } from '../../../../src/lib/voting';
import { existingWorkerVotes } from '../../../../src/lib/workers';
import { buildWitnessCreate, buildWitnessUpdate } from '../../../../src/lib/witness-ops';
import { VESTING_KIND_LABEL } from '../../../../src/lib/vesting';
import { loadAccountTickets, loadVestingBalances, type VestingRowView } from '../../../../src/background/extra-data';
import { loadWitnessAccount } from '../../../../src/background/defi-data';
import type { VoteCandidate, WitnessAccountView } from '../../../../src/lib/messages';
import type { TicketChoice } from '../../../../src/lib/pickers';
import { AmountField, AssetIcon, AssetPickerField, CapsuleTabs, CheckRow, DateTimeField, EmptyState, Icon, Pager, SubmitHint, TextField, useSubmitText } from '../components/ui';
import { manageChain } from '../lib/chain-client';
import { loadCommitteeMember, loadOverview, lookupAccount, lookupAsset, type AssetRef } from '../lib/data';
import { formatProposalExpiration } from '../../../../src/lib/proposal-wrap';
import { useT } from '../lib/i18n';
import { clampPage, matchesQuery, pageCount, pageSlice } from '../lib/list';
import { localInputToChainTime, localInputToChainTimeOrNow, nowLocalInput, plusDaysLocalInput } from '../lib/local-time';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';
import { buildCommitteeMemberCreate, buildCommitteeMemberUpdate, buildVestingBalanceCreate, buildWorkerCreate, vestingPolicy, workerInitializer, type VestingPolicyKind, type WorkerInitKind } from '../lib/ops-build';
import { loadGovernanceBoard, type GovernanceBoard } from '../lib/governance-data';
import {
  GOV_PAGE_SIZE, allocateWorkerBudget, buildVoteAccountUpdate, candidateSupported, defaultCandidateSort,
  filterCandidates, filterWorkers, nextSort, proxyNotice, resolveVotingAccount, safeHttpUrl, savedProxyName,
  sortCandidates, sortWorkers, toggleVoteId, votingDraftDirty, workerNetVotes,
  type CandidateSortKey, type SortDir, type WorkerPhaseFilter, type WorkerSortKey,
} from '../lib/governance';

type Tab = 'witnesses' | 'committee' | 'workers' | 'tickets' | 'vesting';

const TAB_ALIAS: Record<string, Tab> = {
  witnesses: 'witnesses', voting: 'witnesses', witness: 'witnesses',
  committee: 'committee', workers: 'workers', worker: 'workers',
  tickets: 'tickets', vesting: 'vesting',
};

function tabFromMode(mode: string): Tab {
  return TAB_ALIAS[mode] ?? 'witnesses';
}

export function GovernancePage() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [tab, setTab] = useState<Tab>(() => tabFromMode(s.route.mode));
  const [ticketCreate, setTicketCreate] = useState(false);
  const [info, setInfo] = useState<GovernanceBoard | null>(null);
  const [votes, setVotes] = useState<string[]>([]);
  const [proxy, setProxy] = useState('');
  const [savedProxy, setSavedProxy] = useState('');
  const [savedVotes, setSavedVotes] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { setTab(tabFromMode(s.route.mode)); }, [s.route.mode]);

  const reloadVotes = () => {
    if (!s.viewed) { setInfo(null); return; }
    void loadGovernanceBoard(s.viewed.id).then((v) => {
      setInfo(v);
      const nextVotes = [...(v.options.votes ?? [])];
      const nextProxy = savedProxyName(v.options.voting_account, s.viewed!.id, v.proxyName);
      setVotes(nextVotes);
      setSavedVotes(nextVotes);
      setProxy(nextProxy);
      setSavedProxy(nextProxy);
      setErr(null);
    }, (e) => setErr((e as Error).message));
  };
  useEffect(() => { reloadVotes(); }, [s.viewed?.id, s.network, s.refreshKey]);

  const dirty = votingDraftDirty({ savedProxy, draftProxy: proxy, savedVotes, draftVotes: votes });
  const notice = proxyNotice(!isSelfVoting(info?.options.voting_account ?? '', s.viewed?.id ?? ''), proxy, savedProxy);

  const changeTab = (next: Tab) => {
    setTab(next);
    s.go('governance', { mode: next });
  };

  const toggle = (id: string) => setVotes((cur) => toggleVoteId(cur, id));
  const resetDraft = () => {
    setVotes([...savedVotes]);
    setProxy(savedProxy);
    setErr(null);
  };

  const submitVotes = async () => {
    if (!s.viewed || !info) return;
    if (!s.canSign) { setErr(s.signHint); return; }
    setBusy(true); setErr(null);
    try {
      let proxyId: string | null = null;
      if (proxy.trim()) {
        const acc = await lookupAccount(proxy.trim());
        if (!acc) throw new Error(t('找不到该代理账户', 'Proxy account not found'));
        proxyId = acc.id;
      }
      const votingAccount = resolveVotingAccount(proxy, proxyId, s.viewed.id);
      await s.sign([buildVoteAccountUpdate(s.viewed.id, info.options, votingAccount, votes)]);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const names: Record<string, { name: string; kind: VoteKind }> = {};
  for (const x of info?.witnesses ?? []) names[x.voteId] = { name: x.name, kind: 'witness' };
  for (const x of info?.committee ?? []) names[x.voteId] = { name: x.name, kind: 'committee' };
  for (const w of info?.workers ?? []) if (w.voteFor) names[w.voteFor] = { name: w.name || w.accountName || w.id, kind: 'worker' };
  const diff = info ? diffVotes(savedVotes, votes, names) : null;

  return (
    <div className="stack" data-testid="page-governance">
      <section className="card stack" data-testid="gov-header">
        <div className="gov-head">
          <div>
            <h2>{t('治理 / 投票', 'Governance / Voting')}</h2>
            <p className="muted">{t('BTS 持币人可以投票选举出块见证人、理事会成员，并决定预算项目是否获得拨款。', 'BTS holders can vote for block-producing witnesses, committee members, and budget workers.')}</p>
            <p className="small muted">{t('锁仓核心资产 BTS 获取投票权。', 'Lock the core asset BTS to obtain voting power.')}</p>
            {info ? (
              <p className="small muted" data-testid="vote-power">
                {t('投票权（含锁仓票）', 'Voting power (incl. tickets)')} {formatAmount(info.power.total, 5)} BTS
                {' · '}{t('余额 / 挂单中 / 锁仓票', 'Balance / in orders / tickets')} {formatAmount(info.power.balance, 5)} / {formatAmount(info.power.inOrders, 5)} / {formatAmount(info.power.tickets, 5)}
              </p>
            ) : null}
          </div>
          <button type="button" className="primary" data-testid="gov-create-lock" onClick={() => { setTicketCreate(true); changeTab('tickets'); }}>{t('创建锁仓票', 'Create lock')}</button>
        </div>
        <div className="gov-proxy">
          <TextField label={t('投票代理', 'Voting proxy')} value={proxy} onChange={setProxy} testid="vote-proxy" placeholder={t('输入代理账户名，留空表示自己投票', 'Proxy account name; leave empty to vote yourself')} />
          <div className="gov-proxy-actions">
            <button type="button" className="primary" data-testid="vote-save" disabled={!dirty || busy || !info} onClick={() => void submitVotes()}>{s.propose.on ? submitText : t('保存更改', 'Save changes')}</button>
            <button type="button" className="ghost" data-testid="vote-reset" disabled={!dirty || busy} onClick={resetDraft}>{t('重置', 'Reset')}</button>
          </div>
        </div>
        {notice === 'active' ? (
          <div className="banner" data-testid="vote-proxy-note">{t('当前已设置投票代理。按链上规则，代理生效期间本账户自己的见证人、理事会和预算项目投票不计入，改由代理账户的投票决定。清空代理并保存后，本账户自己的投票才会重新生效。', 'A voting proxy is set. While it is active, this account’s own witness, committee and worker votes are ignored and the proxy’s votes are counted instead. Clear the proxy and save to vote directly again.')}</div>
        ) : null}
        {notice === 'pending' ? (
          <div className="banner" data-testid="vote-proxy-pending">{t('保存后将启用该投票代理。代理生效期间，本账户自己勾选的投票不会计入链上结果。', 'Saving will enable this voting proxy. While it is active, votes checked on this account are not counted on chain.')}</div>
        ) : null}
        {diff && dirty ? <p className="small muted" data-testid="vote-diff">{t('新增', 'Added')} {diff.added.map((r) => r.name).join(', ') || t('无', 'none')} · {t('移除', 'Removed')} {diff.removed.map((r) => r.name).join(', ') || t('无', 'none')}{proxy.trim() !== savedProxy.trim() ? ` · ${t('代理', 'Proxy')} ${savedProxy || t('自己', 'self')} → ${proxy.trim() || t('自己', 'self')}` : ''}</p> : null}
        {err ? <div className="banner bad">{err}</div> : null}
        {!s.viewed ? <p className="muted">{t('请先在顶部搜索要查看的账户。', 'Search for an account at the top first.')}</p> : null}
        <CapsuleTabs
          value={tab}
          onChange={changeTab}
          items={[
            ['witnesses', t('见证人', 'Witnesses')],
            ['committee', t('理事会', 'Committee')],
            ['workers', t('预算项目', 'Workers')],
            ['tickets', t('锁仓票', 'Lock tickets')],
            ['vesting', t('锁仓余额', 'Vesting balances')],
          ]}
          testid="gov-tabs"
        />
      </section>
      {tab === 'witnesses' ? <WitnessesTab info={info} votes={votes} onToggle={toggle} /> : null}
      {tab === 'committee' ? <CommitteeTab info={info} votes={votes} onToggle={toggle} /> : null}
      {tab === 'workers' ? <WorkersTab info={info} votes={votes} onToggle={toggle} /> : null}
      {tab === 'tickets' ? <TicketsPanel startCreate={ticketCreate} onCreateConsumed={() => setTicketCreate(false)} /> : null}
      {tab === 'vesting' ? <VestingPanel /> : null}
    </div>
  );
}

function SortHead({ label, active, dir, onClick }: { label: string; active: boolean; dir: SortDir; onClick: () => void }) {
  return (
    <button type="button" className={`gov-sort ${active ? 'on' : ''}`} onClick={onClick}>
      {label}{active ? (dir === 'desc' ? ' ↓' : ' ↑') : ''}
    </button>
  );
}

function VoteToggle({ checked, onChange, testid }: { checked: boolean; onChange: () => void; testid: string }) {
  const t = useT();
  return (
    <button type="button" className={`gov-vote-btn ${checked ? 'on' : ''}`} data-testid={testid} aria-pressed={checked} onClick={onChange} title={checked ? t('取消投票', 'Remove vote') : t('投票', 'Vote')}>
      {checked ? '✓' : ''}
    </button>
  );
}

function AboutLink({ url }: { url?: string }) {
  const href = safeHttpUrl(url);
  if (!href) return <span className="muted">—</span>;
  return <a className="gov-about" href={href} target="_blank" rel="noreferrer" title={href}><Icon name="external" size={16} /></a>;
}

function WitnessesTab({ info, votes, onToggle }: { info: GovernanceBoard | null; votes: string[]; onToggle: (id: string) => void }) {
  const t = useT();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState(defaultCandidateSort());
  const [form, setForm] = useState<'join' | 'update' | null>(null);
  const rows = useMemo(() => sortCandidates(filterCandidates(info?.witnesses ?? [], q), sort.key, sort.dir, votes), [info, q, sort, votes]);
  const shown = pageSlice(rows, clampPage(page, rows.length, GOV_PAGE_SIZE), GOV_PAGE_SIZE);
  return (
    <section className="card stack" data-testid="gov-witnesses">
      <div className="gov-toolbar">
        <label className="gov-filter"><input data-testid="vote-search-witness" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} placeholder={t('筛选...', 'Filter...')} /></label>
        <div className="row-actions">
          <button type="button" className="ghost" data-testid="witness-join-open" onClick={() => setForm(form === 'join' ? null : 'join')}>{t('加入见证人', 'Join witnesses')}</button>
          <button type="button" className="ghost" data-testid="witness-update-open" onClick={() => setForm(form === 'update' ? null : 'update')}>{t('更新见证人', 'Update witness')}</button>
        </div>
      </div>
      {form ? <WitnessForm prefer={form} onClose={() => setForm(null)} /> : null}
      {!info ? <p className="muted">{t('正在读取见证人…', 'Loading witnesses…')}</p> : (
        <CandidateTable rows={shown} start={clampPage(page, rows.length, GOV_PAGE_SIZE) * GOV_PAGE_SIZE} votes={votes} sort={sort} onSort={(key) => { setSort((cur) => nextSort(cur, key, key === 'name' ? 'asc' : 'desc')); setPage(0); }} onToggle={onToggle} kind="witness" />
      )}
      <Pager page={clampPage(page, rows.length, GOV_PAGE_SIZE)} pages={pageCount(rows.length, GOV_PAGE_SIZE)} onChange={setPage} />
    </section>
  );
}

function CommitteeTab({ info, votes, onToggle }: { info: GovernanceBoard | null; votes: string[]; onToggle: (id: string) => void }) {
  const t = useT();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState(defaultCandidateSort());
  const [form, setForm] = useState(false);
  const rows = useMemo(() => sortCandidates(filterCandidates(info?.committee ?? [], q), sort.key, sort.dir, votes), [info, q, sort, votes]);
  const shown = pageSlice(rows, clampPage(page, rows.length, GOV_PAGE_SIZE), GOV_PAGE_SIZE);
  return (
    <section className="card stack" data-testid="gov-committee">
      <div className="gov-toolbar">
        <label className="gov-filter"><input data-testid="vote-search-committee" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} placeholder={t('筛选...', 'Filter...')} /></label>
        <div className="row-actions">
          <button type="button" className="ghost" data-testid="committee-join-open" onClick={() => setForm((v) => !v)}>{t('加入理事会', 'Join committee')}</button>
        </div>
      </div>
      {form ? <CommitteeForm onClose={() => setForm(false)} /> : null}
      {!info ? <p className="muted">{t('正在读取理事会…', 'Loading committee…')}</p> : (
        <CandidateTable rows={shown} start={clampPage(page, rows.length, GOV_PAGE_SIZE) * GOV_PAGE_SIZE} votes={votes} sort={sort} onSort={(key) => { setSort((cur) => nextSort(cur, key, key === 'name' ? 'asc' : 'desc')); setPage(0); }} onToggle={onToggle} kind="committee" />
      )}
      <Pager page={clampPage(page, rows.length, GOV_PAGE_SIZE)} pages={pageCount(rows.length, GOV_PAGE_SIZE)} onChange={setPage} />
    </section>
  );
}

function CandidateTable({ rows, start, votes, sort, onSort, onToggle, kind }: {
  rows: VoteCandidate[]; start: number; votes: string[]; sort: { key: CandidateSortKey; dir: SortDir };
  onSort: (key: CandidateSortKey) => void; onToggle: (id: string) => void; kind: 'witness' | 'committee';
}) {
  const t = useT();
  return (
    <div className="gov-table-wrap">
      <table className="gov-table" data-testid={`vote-list-${kind}`}>
        <thead>
          <tr>
            <th>#</th>
            <th><SortHead label={t('名称', 'Name')} active={sort.key === 'name'} dir={sort.dir} onClick={() => onSort('name')} /></th>
            <th>{t('简介', 'About')}</th>
            <th><SortHead label={t('票数', 'Votes')} active={sort.key === 'votes'} dir={sort.dir} onClick={() => onSort('votes')} /></th>
            <th><SortHead label={t('状态', 'Status')} active={sort.key === 'status'} dir={sort.dir} onClick={() => onSort('status')} /></th>
            <th><SortHead label={t('已支持', 'Supported')} active={sort.key === 'supported'} dir={sort.dir} onClick={() => onSort('supported')} /></th>
            <th>{t('投票', 'Vote')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const on = candidateSupported(votes, row.voteId);
            return (
              <tr key={row.voteId} className={on ? 'supported' : ''} data-testid={`vote-${kind}`}>
                <td>{start + i + 1}</td>
                <td><b>{row.name}</b></td>
                <td><AboutLink url={row.url} /></td>
                <td>{formatAmount(row.totalVotes, 5)}</td>
                <td>{row.active ? t('活跃', 'Active') : t('备用', 'Backup')}</td>
                <td>{on ? t('是', 'Yes') : t('否', 'No')}</td>
                <td><VoteToggle checked={on} onChange={() => onToggle(row.voteId)} testid={`vote-toggle-${kind}`} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function WorkersTab({ info, votes, onToggle }: { info: GovernanceBoard | null; votes: string[]; onToggle: (id: string) => void }) {
  const t = useT();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [phase, setPhase] = useState<WorkerPhaseFilter>('active');
  const [hideLegacy, setHideLegacy] = useState(true);
  const [sort, setSort] = useState<{ key: WorkerSortKey; dir: SortDir }>({ key: 'votes', dir: 'desc' });
  const [create, setCreate] = useState(false);
  const allocated = useMemo(() => info ? allocateWorkerBudget(info.workers, info.dailyBudget || info.workerBudget || '0') : [], [info]);
  const proposedCount = filterWorkers(allocated, '', 'proposed', hideLegacy).length;
  const activeCount = filterWorkers(allocated, '', 'active', hideLegacy).length;
  const rows = useMemo(() => sortWorkers(filterWorkers(allocated, q, phase, hideLegacy), sort.key, sort.dir), [allocated, q, phase, hideLegacy, sort]);
  const shown = pageSlice(rows, clampPage(page, rows.length, GOV_PAGE_SIZE), GOV_PAGE_SIZE);
  const missing = existingWorkerVotes(votes).filter((id) => !(info?.workers ?? []).some((w) => w.voteFor === id));
  return (
    <section className="card stack" data-testid="gov-workers">
      <div className="gov-toolbar">
        <label className="gov-filter"><input data-testid="vote-search-worker" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} placeholder={t('筛选...', 'Filter...')} /></label>
        <div className="gov-worker-filters">
          <label className="check-line"><input type="radio" name="worker-phase" checked={phase === 'proposed'} onChange={() => { setPhase('proposed'); setPage(0); }} data-testid="worker-phase-proposed" />{t('提案中', 'Proposed')} ({proposedCount})</label>
          <label className="check-line"><input type="radio" name="worker-phase" checked={phase === 'active'} onChange={() => { setPhase('active'); setPage(0); }} data-testid="worker-phase-active" />{t('生效中', 'Active')} ({activeCount})</label>
          <label className="check-line"><input type="checkbox" checked={hideLegacy} onChange={() => { setHideLegacy((v) => !v); setPage(0); }} data-testid="worker-hide-legacy" />{t('隐藏旧提案', 'Hide legacy proposals')}</label>
        </div>
        <button type="button" className="ghost" data-testid="worker-create-open" onClick={() => setCreate((v) => !v)}>{t('创建新预算项目', 'Create new worker')}</button>
      </div>
      <dl className="kv" data-testid="worker-summary">
        <dt>{t('激活所需票数（BTS）', 'Votes required to activate (BTS)')}</dt>
        <dd>{info?.voteThreshold ? formatAmount(info.voteThreshold, 5) : '—'}</dd>
        <dt>{t('每日预算（BTS）', 'Daily budget (BTS)')}</dt>
        <dd>{formatAmount(info?.dailyBudget || info?.workerBudget || '0', 5)}</dd>
      </dl>
      {info?.workersNote ? <div className="banner">{info.workersNote}</div> : null}
      {create ? <WorkerCreateForm onClose={() => setCreate(false)} /> : null}
      {!info ? <p className="muted">{t('正在读取预算项目…', 'Loading workers…')}</p> : (
        <div className="gov-table-wrap">
          <table className="gov-table" data-testid="vote-list-worker">
            <thead>
              <tr>
                <th>#</th>
                <th><SortHead label="ID" active={sort.key === 'id'} dir={sort.dir} onClick={() => { setSort((cur) => nextSort(cur, 'id', 'asc')); setPage(0); }} /></th>
                <th><SortHead label={t('描述', 'Description')} active={sort.key === 'description'} dir={sort.dir} onClick={() => { setSort((cur) => nextSort(cur, 'description', 'asc')); setPage(0); }} /></th>
                <th><SortHead label={t('票数', 'Votes')} active={sort.key === 'votes'} dir={sort.dir} onClick={() => { setSort((cur) => nextSort(cur, 'votes')); setPage(0); }} /></th>
                <th><SortHead label={t('周期', 'Duration')} active={sort.key === 'period'} dir={sort.dir} onClick={() => { setSort((cur) => nextSort(cur, 'period', 'asc')); setPage(0); }} /></th>
                <th>{t('资金比例', 'Funding')}</th>
                <th>{t('剩余预算（BTS）', 'Remaining budget (BTS)')}</th>
                <th><SortHead label={t('每日支付（BTS）', 'Daily pay (BTS)')} active={sort.key === 'dailyPay'} dir={sort.dir} onClick={() => { setSort((cur) => nextSort(cur, 'dailyPay')); setPage(0); }} /></th>
                <th>{t('投票', 'Vote')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((w, i) => {
                const on = candidateSupported(votes, w.voteFor);
                return (
                  <tr key={w.id} className={on ? 'supported' : ''} data-testid="vote-worker">
                    <td>{clampPage(page, rows.length, GOV_PAGE_SIZE) * GOV_PAGE_SIZE + i + 1}</td>
                    <td>{w.id}</td>
                    <td>
                      <div className="row-title">{w.name || w.id}</div>
                      <div className="row-sub">{w.accountName || w.accountId}{safeHttpUrl(w.url) ? <> · <AboutLink url={w.url} /></> : null}</div>
                    </td>
                    <td>{formatAmount(workerNetVotes(w).toString(), 5)}</td>
                    <td>{w.begin.slice(0, 10)} – {w.end.slice(0, 10)}</td>
                    <td>{w.phase === 'ended' ? '—' : `${w.fundedPercent.toFixed(2)}%`}</td>
                    <td>{w.phase === 'active' ? formatAmount(w.rest, 5) : '—'}</td>
                    <td>{formatAmount(w.dailyPay, 5)}</td>
                    <td><VoteToggle checked={on} onChange={() => onToggle(w.voteFor)} testid="vote-toggle-worker" /></td>
                  </tr>
                );
              })}
              {missing.map((id) => (
                <tr key={id} data-testid="vote-worker-existing">
                  <td>—</td><td colSpan={7}>{t('已有预算项目票', 'Existing worker vote')} · {id}</td>
                  <td><VoteToggle checked={votes.includes(id)} onChange={() => onToggle(id)} testid="vote-toggle-worker" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={clampPage(page, rows.length, GOV_PAGE_SIZE)} pages={pageCount(rows.length, GOV_PAGE_SIZE)} onChange={setPage} />
    </section>
  );
}

function WitnessForm({ prefer, onClose }: { prefer: 'join' | 'update'; onClose: () => void }) {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const prefix = s.network === 'testnet' ? 'TEST' : 'BTS';
  const [view, setView] = useState<WitnessAccountView | null>(null);
  const [url, setUrl] = useState('');
  const [signingKey, setSigningKey] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const reload = () => {
    if (!s.viewed) { setView(null); setLoading(false); return; }
    setLoading(true); setErr(null);
    void loadWitnessAccount(manageChain, s.viewed.id).then((v) => {
      setView(v);
      setUrl(v.witness?.url ?? '');
      setSigningKey(v.witness?.signingKey ?? '');
    }, (e) => { setView(null); setErr((e as Error).message); }).finally(() => setLoading(false));
  };
  useEffect(() => { reload(); }, [s.viewed?.id, s.network, s.refreshKey]);
  const witness = view?.witness ?? null;
  const submit = async () => {
    if (!s.viewed || !view) return;
    setBusy(true); setErr(null);
    try {
      const op = witness
        ? buildWitnessUpdate({ accountId: s.viewed.id, witnessId: witness.id, currentUrl: witness.url, currentSigningKey: witness.signingKey, url, signingKey, prefix })
        : buildWitnessCreate({ accountId: s.viewed.id, url, signingKey, prefix });
      await s.sign([op]);
      reload();
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <div className="subcard" data-testid="gov-witness">
      <div className="page-head">
        <h3>{witness || prefer === 'update' ? t('更新见证人', 'Update witness') : t('加入见证人', 'Join witnesses')}</h3>
        <button type="button" className="ghost" onClick={onClose}>{t('收起', 'Close')}</button>
      </div>
      {loading ? <p className="muted">{t('正在读取见证人信息…', 'Loading witness information…')}</p> : null}
      {!loading && err && !view ? <div className="banner bad">{err}</div> : null}
      {view && !witness && !view.isLifetime ? (
        <div data-testid="witness-need-ltm">
          <p>{t('创建见证人需要终身会员。请先到账户权限页完成升级。', 'Creating a witness requires a lifetime membership. Upgrade on the permissions page first.')}</p>
          <div className="actions"><button type="button" className="ghost" onClick={() => s.go('permissions', { mode: 'ltm' })}>{t('去升级终身会员', 'Upgrade to lifetime member')}</button></div>
        </div>
      ) : null}
      {view && (witness || view.isLifetime) ? (
        <>
          {prefer === 'join' && witness ? <p className="muted">{t('这个账户已经是见证人，可在此更新网址和出块签名公钥。', 'This account is already a witness. You can update the URL and block-signing key here.')}</p> : null}
          {prefer === 'update' && !witness ? <p className="muted">{t('这个账户还不是见证人。填写网址和出块签名公钥即可创建。', 'This account is not a witness yet. Enter a URL and the block-signing public key to create one.')}</p> : null}
          {witness ? (
            <dl className="kv" data-testid="witness-current">
              <dt>{t('见证人', 'Witness')}</dt><dd>{witness.id}</dd>
              <dt>{t('当前网址', 'Current URL')}</dt><dd>{witness.url || t('（空）', '(empty)')}</dd>
              <dt>{t('当前出块签名公钥', 'Current block-signing key')}</dt><dd className="mono-secret">{witness.signingKey}</dd>
            </dl>
          ) : <p className="muted">{t('这个账户还不是见证人。填写网址和出块签名公钥即可创建。', 'This account is not a witness yet. Enter a URL and the block-signing public key to create one.')}</p>}
          <TextField label={t('网址', 'URL')} value={url} onChange={setUrl} testid="witness-url" placeholder="https://" />
          <TextField label={t('出块签名公钥', 'Block-signing public key')} value={signingKey} onChange={setSigningKey} testid="witness-key" placeholder={`${prefix}…`} />
          {signingKey ? <p className="mono-secret" data-testid="witness-key-full">{signingKey}</p> : null}
          {err ? <div className="banner bad">{err}</div> : null}
          <div className="actions"><button type="button" className="primary" data-testid="witness-continue" disabled={!s.canSign || busy} onClick={() => void submit()}>{submitText}</button></div>
        </>
      ) : null}
    </div>
  );
}

function CommitteeForm({ onClose }: { onClose: () => void }) {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [url, setUrl] = useState('');
  const [member, setMember] = useState<{ id: string; url: string; totalVotes: string; voteId: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!s.viewed) { setMember(null); setLoading(false); return; }
    setLoading(true);
    void loadCommitteeMember(s.viewed.id).then((row) => {
      setMember(row);
      setUrl(row?.url ?? '');
    }, () => setMember(null)).finally(() => setLoading(false));
  }, [s.viewed?.id, s.network, s.refreshKey]);
  return (
    <div className="subcard" data-testid="gov-committee-form">
      <div className="page-head">
        <h3>{member ? t('更新理事会成员', 'Update committee member') : t('加入理事会', 'Join committee')}</h3>
        <button type="button" className="ghost" onClick={onClose}>{t('收起', 'Close')}</button>
      </div>
      {loading ? <p className="muted">{t('正在查询理事会身份…', 'Checking committee membership…')}</p> : null}
      {member ? (
        <dl className="kv" data-testid="committee-current">
          <dt>{t('成员 ID', 'Member id')}</dt><dd>{member.id}</dd>
          <dt>{t('投票数', 'Votes')}</dt><dd>{formatAmount(member.totalVotes, 5)}</dd>
          <dt>{t('网址', 'URL')}</dt><dd>{member.url || t('（空）', '(empty)')}</dd>
        </dl>
      ) : !loading ? (
        <p className="muted">{t('当前账户还不是理事会成员。注册后会出现在理事会投票名单中。', 'This account is not a committee member yet. After registering it appears on the committee ballot.')}</p>
      ) : null}
      {!loading ? (
        <>
          <TextField label={t('网址', 'URL')} value={url} onChange={setUrl} testid="committee-url" placeholder="https://" />
          {err ? <div className="banner bad">{err}</div> : null}
          <div className="actions"><button type="button" className="primary" data-testid="committee-go" disabled={!s.canSign || busy} onClick={() => void (async () => {
            if (!s.viewed) return;
            setBusy(true); setErr(null);
            try {
              await s.sign([member ? buildCommitteeMemberUpdate(s.viewed.id, member.id, url) : buildCommitteeMemberCreate(s.viewed.id, url)]);
            } catch (e) { setErr((e as Error).message); }
            finally { setBusy(false); }
          })()}>{s.propose.on ? submitText : (member ? t('更新理事会成员', 'Update committee member') : t('注册理事会成员', 'Register as committee member'))}</button></div>
        </>
      ) : null}
    </div>
  );
}

function WorkerCreateForm({ onClose }: { onClose: () => void }) {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [pay, setPay] = useState('');
  const [begin, setBegin] = useState(nowLocalInput());
  const [end, setEnd] = useState(plusDaysLocalInput(30));
  const [kind, setKind] = useState<WorkerInitKind>('vesting');
  const [vestDays, setVestDays] = useState('7');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="subcard" data-testid="gov-worker">
      <div className="page-head">
        <h3>{t('创建新预算项目', 'Create new worker')}</h3>
        <button type="button" className="ghost" onClick={onClose}>{t('收起', 'Close')}</button>
      </div>
      <p className="muted">{t('预算项目按日薪从工人预算支付。锁仓发放会把日薪先放入锁仓余额。', 'A worker is paid daily from the worker budget. Vesting pay is placed in a vesting balance first.')}</p>
      <TextField label={t('名称', 'Name')} value={name} onChange={setName} testid="worker-name" />
      <TextField label={t('网址', 'URL')} value={url} onChange={setUrl} />
      <AmountField label={t('日薪（BTS）', 'Daily pay (BTS)')} value={pay} onChange={setPay} unit="BTS" icon="BTS" />
      <DateTimeField label={t('开始时间', 'Begin')} value={begin} onChange={setBegin} testid="worker-begin" />
      <DateTimeField label={t('结束时间', 'End')} value={end} onChange={setEnd} testid="worker-end" />
      <CapsuleTabs value={kind} onChange={setKind} items={[['vesting', t('锁仓发放', 'Vesting')], ['refund', t('退款', 'Refund')], ['burn', t('销毁', 'Burn')]]} />
      {kind === 'vesting' ? <AmountField label={t('锁仓天数', 'Vesting days')} value={vestDays} onChange={setVestDays} /> : null}
      {err ? <div className="banner bad">{err}</div> : null}
      <div className="actions"><button type="button" className="primary" data-testid="worker-go" disabled={!s.canSign || busy} onClick={() => void (async () => {
        if (!s.viewed) return;
        setBusy(true); setErr(null);
        try {
          await s.sign([buildWorkerCreate({
            owner: s.viewed.id, begin: localInputToChainTime(begin), end: localInputToChainTime(end),
            dailyPay: parseAmount(pay, 5), name, url, initializer: workerInitializer(kind, Number(vestDays)),
          })]);
        } catch (e) { setErr((e as Error).message); }
        finally { setBusy(false); }
      })()}>{s.propose.on ? submitText : t('创建预算项目', 'Create worker')}</button></div>
    </div>
  );
}

function TicketsPanel({ startCreate, onCreateConsumed }: { startCreate?: boolean; onCreateConsumed?: () => void }) {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [mode, setMode] = useState<'list' | 'create'>('list');
  const [tickets, setTickets] = useState<TicketChoice[]>([]);
  const [ticketId, setTicketId] = useState('');
  const [asset, setAsset] = useState<AssetRef | null>(null);
  const [amount, setAmount] = useState('');
  const [target, setTarget] = useState('1');
  const selected = tickets.find((tk) => tk.id === ticketId) ?? null;
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    void lookupAsset('BTS').then((a) => { if (a) setAsset({ id: a.id, symbol: a.symbol, precision: a.precision }); }).catch(() => {});
  }, [s.network]);
  useEffect(() => {
    if (startCreate) { setMode('create'); onCreateConsumed?.(); }
  }, [startCreate]);
  useEffect(() => {
    if (!s.viewed) { setTickets([]); setLoaded(true); return; }
    void loadAccountTickets(manageChain, s.viewed.id).then((r) => {
      setTickets(r.tickets);
      setLoaded(true);
      if (!startCreate && r.tickets.length === 0) setMode('create');
      else if (r.tickets.length === 1 && r.tickets[0]!.currentType !== 4) setTicketId(r.tickets[0]!.id);
    }, () => { setTickets([]); setLoaded(true); });
  }, [s.viewed?.id, s.network, s.refreshKey]);

  const shown = tickets.filter((tk) => matchesQuery(query, tk.id, tk.assetId, String(tk.currentType)));
  useEffect(() => {
    if (!selected) return;
    const next = TICKET_TYPES.find((x) => x.id !== selected.targetType && x.id !== 4)?.id
      ?? TICKET_TYPES.find((x) => x.id !== selected.targetType)?.id
      ?? 0;
    setTarget(String(next));
  }, [selected?.id, selected?.currentType]);
  const submit = async () => {
    if (!s.viewed || !asset) return;
    setBusy(true); setErr(null);
    try {
      if (asset.id !== '1.3.0') throw new Error(t('锁仓票只能使用 BTS', 'Lock tickets can only use BTS'));
      if (mode === 'create') {
        await s.sign([['ticket_create', {
          fee: FEE, account: s.viewed.id, target_type: Number(target),
          amount: { amount: parseAmount(amount, asset.precision).toString(), asset_id: '1.3.0' }, extensions: [],
        }]]);
      } else {
        if (!selected) throw new Error(t('请选择一张锁仓票', 'Choose a ticket'));
        if (selected.currentType === 4) throw new Error(t('永久锁定的票不能修改', 'A forever-locked ticket cannot be updated'));
        if (Number(target) === selected.targetType) throw new Error(t('目标类型必须与当前目标不同', 'The target type must change'));
        await s.sign([['ticket_update', {
          fee: FEE, ticket: ticketId.trim(), account: s.viewed.id, target_type: Number(target),
          amount_for_new_target: amount.trim() ? { amount: parseAmount(amount, asset.precision).toString(), asset_id: '1.3.0' } : undefined,
          extensions: [],
        }]]);
      }
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <section className="card stack" data-testid="gov-tickets">
      <div className="page-head">
        <h3>{mode === 'create' ? t('新建锁仓', 'New lock') : t('我的锁仓票', 'My lock tickets')}</h3>
        <button type="button" className="primary" data-testid="lock-create-open" onClick={() => { setMode(mode === 'create' ? 'list' : 'create'); setTicketId(''); setAmount(''); setTarget('1'); }}>{mode === 'create' ? t('返回我的锁仓票', 'Back to my tickets') : t('新建锁仓', 'New lock')}</button>
      </div>
      {mode === 'list' ? (
        <>
          {loaded && tickets.length === 0 ? <EmptyState text={t('当前账户还没有锁仓票。', 'This account has no lock tickets yet.')} action={t('新建锁仓', 'New lock')} onAction={() => setMode('create')} testid="tickets-empty" /> : null}
          <TextField label={t('搜索我的锁仓票', 'Search your tickets')} value={query} onChange={(v) => { setQuery(v); setPage(0); }} />
          <div className="stack" data-testid="lock-tickets">
            {pageSlice(shown, clampPage(page, shown.length)).map((tk) => (
              <div key={tk.id} className="subcard" data-testid="lock-ticket-row">
                <div className="hero-id">
                  <AssetIcon symbol="BTS" />
                  <div>
                    <div className="row-title">{t(TICKET_TYPES.find((x) => x.id === tk.currentType)?.zh ?? '票', TICKET_TYPES.find((x) => x.id === tk.currentType)?.en ?? 'Ticket')} · {formatAmount(tk.amount, 5)}</div>
                    <div className="row-sub">{tk.id} · {tk.status || t('状态未知', 'Unknown status')}{tk.currentType !== tk.targetType ? ` · ${t('目标', 'Target')} ${t(TICKET_TYPES.find((x) => x.id === tk.targetType)?.zh ?? '', TICKET_TYPES.find((x) => x.id === tk.targetType)?.en ?? '')}` : ''}{tk.nextTypeDowngradeTime ? ` · ${t('下次变更', 'Next change')} ${formatProposalExpiration(tk.nextTypeDowngradeTime).local}` : ''}{tk.currentType === 4 ? ` · ${t('永久锁定，不能修改', 'Locked forever, cannot update')}` : ''}</div>
                  </div>
                </div>
                <div className="row-actions">
                  <button type="button" className="ghost" data-testid="lock-edit" disabled={tk.currentType === 4} onClick={() => { setTicketId(ticketId === tk.id ? '' : tk.id); setAmount(''); }}>{t('修改', 'Edit')}</button>
                </div>
                {ticketId === tk.id && tk.currentType !== 4 ? (
                  <div className="stack" data-testid="lock-edit-form">
                    <CapsuleTabs value={target} onChange={setTarget} items={TICKET_TYPES.filter((x) => x.id !== tk.targetType).map((x) => [String(x.id), t(x.zh, x.en)])} />
                    <AmountField label={t('数量（可选，转入新目标）', 'Amount (optional, move to new target)')} value={amount} onChange={setAmount} unit="BTS" icon="BTS" testid="lock-amount" />
                    <div className="actions"><button type="button" className="primary" data-testid="lock-continue" disabled={!s.canSign || busy} onClick={() => void submit()}>{submitText}</button></div>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          <Pager page={clampPage(page, shown.length)} pages={pageCount(shown.length)} onChange={setPage} />
        </>
      ) : (
        <>
          <CapsuleTabs value={target} onChange={setTarget} items={TICKET_TYPES.filter((x) => x.id !== 0).map((x) => [String(x.id), t(x.zh, x.en)])} />
          <p className="small muted">{t('锁仓票资产固定为 BTS。', 'Lock tickets always use BTS.')} {asset ? `${asset.symbol} ${asset.id}` : ''}</p>
          <AmountField label={t('数量', 'Amount')} value={amount} onChange={setAmount} unit="BTS" icon="BTS" testid="lock-amount" />
          <p className="small muted">{t('提前将锁仓改为活期需要等待解锁期。永久锁定无法再解锁。', 'Changing a lock back to liquid requires a waiting period. A forever lock cannot be unlocked.')}</p>
          <div className="actions"><button type="button" className="primary" data-testid="lock-continue" disabled={!s.canSign || busy || !amount} onClick={() => void submit()}>{submitText}</button></div>
          <SubmitHint hint={!s.canSign ? s.signHint : !amount ? t('请填写锁仓数量。', 'Enter the lock amount.') : null} />
        </>
      )}
      {err ? <div className="banner bad">{err}</div> : null}
    </section>
  );
}

function VestingPanel() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [sub, setSub] = useState<'withdraw' | 'create'>('withdraw');
  const [rows, setRows] = useState<VestingRowView[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [pick, setPick] = useState('');
  const [amount, setAmount] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showZero, setShowZero] = useState(false);
  const reload = () => {
    if (!s.viewed) { setRows([]); return; }
    void loadVestingBalances(manageChain, s.viewed.id).then((book) => {
      setRows(book.rows);
      setNote(book.note.unsupported ? t('当前节点没有锁仓余额接口。', 'This node has no vesting-balance API.') : (book.note.error ?? null));
    }, (e) => setErr((e as Error).message));
  };
  useEffect(() => { reload(); }, [s.viewed?.id, s.network, s.refreshKey]);
  const shown = rows.filter((r) => (showZero || BigInt(r.total) > 0n) && matchesQuery(query, r.id, r.symbol, r.kind, r.assetId));
  const row = rows.find((r) => r.id === pick) ?? null;
  const submit = async () => {
    if (!s.viewed || !row) return;
    setBusy(true); setErr(null);
    try {
      const raw = parseAmount(amount, row.precision);
      if (raw > BigInt(row.withdrawable)) throw new Error(t('超过当前可提取数量', 'Above the amount withdrawable now'));
      await s.sign([['vesting_balance_withdraw', { fee: FEE, vesting_balance: row.id, owner: s.viewed.id, amount: { amount: raw.toString(), asset_id: row.assetId } }]]);
      reload();
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <section className="card stack" data-testid="gov-vesting">
      <CapsuleTabs value={sub} onChange={setSub} items={[['withdraw', t('可提取', 'Withdrawable')], ['create', t('创建', 'Create')]]} testid="vesting-tabs" />
      {sub === 'withdraw' ? (
        <>
          <p className="muted">{t('可提取数量按链上规则用当前时间计算。', 'Withdrawable amounts use chain time.')}</p>
          {note ? <div className="banner">{note}</div> : null}
          <TextField label={t('搜索锁仓余额', 'Search vesting balances')} value={query} onChange={(v) => { setQuery(v); setPage(0); }} />
          <CheckRow checked={showZero} onChange={() => setShowZero((v) => !v)} title={t('显示余额为 0 的记录', 'Show zero-balance records')} testid="vesting-show-zero" />
          <div className="picker" data-testid="vesting-list" style={{ maxHeight: 'none' }}>
            {pageSlice(shown, clampPage(page, shown.length)).length === 0 ? <EmptyState text={t('没有锁仓余额。', 'No vesting balances.')} action={t('去创建', 'Create one')} onAction={() => setSub('create')} testid="vesting-empty" /> : pageSlice(shown, clampPage(page, shown.length)).map((r) => {
              const lab = VESTING_KIND_LABEL[r.kind];
              return (
                <button key={r.id} type="button" className={`pick-row ${pick === r.id ? 'on' : ''}`} data-testid="vesting-row" onClick={() => { setPick(r.id); setAmount(formatAmount(r.withdrawable, r.precision).replace(/,/g, '')); }}>
                  <AssetIcon symbol={r.symbol} />
                  <div>
                    <div className="row-title">{lab ? t(lab.zh, lab.en) : r.kind} · {r.symbol}</div>
                    <div className="row-sub">{r.id} · {t('总额', 'Total')} {formatAmount(r.total, r.precision)} · {t('现在可取', 'Withdrawable now')} {formatAmount(r.withdrawable, r.precision)}</div>
                  </div>
                </button>
              );
            })}
          </div>
          <Pager page={clampPage(page, shown.length)} pages={pageCount(shown.length)} onChange={setPage} />
          {row && BigInt(row.withdrawable) > 0n ? <AmountField label={t('提取数量', 'Amount to withdraw')} value={amount} onChange={setAmount} unit={row.symbol} icon={row.symbol} testid="vesting-amount" /> : null}
          {err ? <div className="banner bad">{err}</div> : null}
          <div className="actions"><button type="button" className="primary" data-testid="vesting-continue" disabled={!s.canSign || busy || !row || BigInt(row?.withdrawable ?? '0') <= 0n || !amount} onClick={() => void submit()}>{submitText}</button></div>
        </>
      ) : <VestingCreateForm />}
    </section>
  );
}

function VestingCreateForm() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [owner, setOwner] = useState('');
  const [asset, setAsset] = useState<AssetRef | null>(null);
  const [held, setHeld] = useState<AssetRef[]>([]);
  const [amount, setAmount] = useState('');
  const [kind, setKind] = useState<VestingPolicyKind>('cdd');
  const [begin, setBegin] = useState(nowLocalInput());
  const [cliffDays, setCliffDays] = useState('0');
  const [durationDays, setDurationDays] = useState('30');
  const [vestDays, setVestDays] = useState('180');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void lookupAsset('BTS').then((a) => { if (a) setAsset({ id: a.id, symbol: a.symbol, precision: a.precision }); }).catch(() => {}); }, [s.network]);
  useEffect(() => { if (s.viewed && !owner) setOwner(s.viewed.name); }, [s.viewed?.name]);
  useEffect(() => {
    if (!s.viewed) { setHeld([]); return; }
    void loadOverview(s.viewed).then((d) => setHeld(d.balances.map((b) => ({ id: b.id, symbol: b.symbol, precision: b.precision })))).catch(() => setHeld([]));
  }, [s.viewed?.id, s.refreshKey]);
  return (
    <div className="stack" data-testid="vesting-create">
      <h3>{t('创建锁仓余额', 'Create vesting balance')}</h3>
      <p className="small muted">{t('线性释放按开始时间、悬崖期和总时长解锁。CDD 按币天累积，达到锁仓秒数后可领取。即时策略创建后即可提取。', 'Linear vesting unlocks after the start, cliff and duration. CDD vesting accrues coin-days until the vesting seconds are reached. Instant vesting can be withdrawn immediately.')}</p>
      <TextField label={t('接收账户', 'Owner')} value={owner} onChange={setOwner} testid="vesting-owner" />
      {held.length ? (
        <div className="picker" data-testid="vesting-held-assets">
          {held.map((a) => (
            <button key={a.id} type="button" className={`pick-row ${asset?.id === a.id ? 'on' : ''}`} onClick={() => setAsset(a)}>
              <AssetIcon symbol={a.symbol} />
              <div><div className="row-title">{a.symbol}</div><div className="row-sub">{a.id}</div></div>
            </button>
          ))}
        </div>
      ) : null}
      <AssetPickerField label={t('资产（可选择当前账户持有的任意资产）', 'Asset (any asset held by this account)')} value={asset} onChange={setAsset} testid="vesting-asset" />
      <AmountField label={t('数量', 'Amount')} value={amount} onChange={setAmount} unit={asset?.symbol} icon={asset?.symbol} testid="vesting-create-amount" />
      <CapsuleTabs value={kind} onChange={setKind} items={[['cdd', t('CDD 币天', 'CDD')], ['linear', t('线性释放', 'Linear')], ['instant', t('即时', 'Instant')]]} />
      {kind !== 'instant' ? <DateTimeField label={t('开始时间', 'Start')} value={begin} onChange={setBegin} testid="vesting-begin" /> : null}
      {kind === 'linear' ? (
        <div className="two-col">
          <AmountField label={t('悬崖期（天）', 'Cliff (days)')} value={cliffDays} onChange={setCliffDays} />
          <AmountField label={t('释放时长（天）', 'Duration (days)')} value={durationDays} onChange={setDurationDays} />
        </div>
      ) : null}
      {kind === 'cdd' ? <AmountField label={t('锁仓天数', 'Vesting days')} value={vestDays} onChange={setVestDays} /> : null}
      {err ? <div className="banner bad">{err}</div> : null}
      <div className="actions"><button type="button" className="primary" data-testid="vesting-create-go" disabled={!s.canSign || busy || !amount} onClick={() => void (async () => {
        if (!s.viewed || !asset) return;
        setBusy(true); setErr(null);
        try {
          const acc = await lookupAccount(owner.trim() || s.viewed.name);
          if (!acc) throw new Error(t('找不到接收账户', 'Owner not found'));
          const start = localInputToChainTimeOrNow(begin);
          const policy = vestingPolicy(kind, {
            begin: start, cliffSec: Math.round(Number(cliffDays) * 86400), durationSec: Math.round(Number(durationDays) * 86400),
            startClaim: start, vestingSec: Math.round(Number(vestDays) * 86400),
          });
          await s.sign([buildVestingBalanceCreate({ creator: s.viewed.id, owner: acc.id, assetId: asset.id, amount: parseAmount(amount, asset.precision), policy })]);
        } catch (e) { setErr((e as Error).message); }
        finally { setBusy(false); }
      })()}>{submitText}</button></div>
    </div>
  );
}
