import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer } from './prefs';
import { HelpTip, PageHeader, TxSuccess } from './kit';
import { gloss } from '../lib/glossary';
import { formatAmount, shownError } from '../lib/amount';
import { buildVotingOptions, diffVotes, isSelfVoting, PROXY_TO_SELF, type VoteKind } from '../lib/voting';
import { existingWorkerVotes } from '../lib/workers';
import type { VoteCandidate, VotingInfo, WalletState } from '../lib/messages';
import { ConfirmOps, useOpsFlow } from './ops-flow';
import { usePropose } from './propose';

export function VotingScreen({ state, accountId, watchOnly, onBack }: { state: WalletState; accountId: string; watchOnly: boolean; onBack: () => void }) {
  const t = useT();
  const explorer = useExplorer(state.network);
  const flow = useOpsFlow(accountId);
  const propose = usePropose(accountId, state.accounts.filter((a) => a.network === state.network));
  const load = useAsync();
  const [info, setInfo] = useState<VotingInfo | null>(null);
  const [proxy, setProxy] = useState('');
  const [useProxy, setUseProxy] = useState(false);
  const [votes, setVotes] = useState<string[]>([]);
  const [qW, setQW] = useState('');
  const [qC, setQC] = useState('');
  const [qWorker, setQWorker] = useState('');
  const [workerShown, setWorkerShown] = useState(20);
  const [voteNote, setVoteNote] = useState<React.ReactNode>(null);
  const [extraW, setExtraW] = useState<VoteCandidate[]>([]);
  const [extraC, setExtraC] = useState<VoteCandidate[]>([]);
  const reload = () => load.run(async () => {
    const v = await send<VotingInfo>({ type: 'getVotingInfo', accountId });
    setInfo(v);
    setVotes([...(v.options.votes ?? [])]);
    const self = isSelfVoting(v.options.voting_account, accountId);
    setUseProxy(!self);
    setProxy(self ? '' : (v.proxyName || v.options.voting_account));
    return v;
  });
  useEffect(() => { void reload(); }, [accountId]);

  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={t('投票已提交', 'Vote submitted')} message={t('交易已提交。可在区块浏览器查看。', 'Submitted. View it in the explorer.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={onBack} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (flow.step === 'confirm' && flow.preview) {
    return <ConfirmOps title={t('确认投票', 'Confirm vote')} preview={flow.preview} operations={flow.ops} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={state.accounts.find((a) => a.id === accountId)?.name ?? ''} requiresOwner={flow.preview.requiresOwner} onBack={flow.backToForm} onSubmit={flow.runExecute} details={voteNote} />;
  }

  const toggle = (id: string) => setVotes((v) => v.includes(id) ? v.filter((x) => x !== id) : [...v, id]);
  const search = (kind: 'witness' | 'committee', q: string) => void send<VoteCandidate[]>({ type: 'lookupVoteCandidates', kind, prefix: q }).then((r) => kind === 'witness' ? setExtraW(r) : setExtraC(r));
  const submit = async () => {
    if (!info) return;
    let votingAccount = PROXY_TO_SELF;
    if (useProxy) {
      const name = proxy.trim().toLowerCase();
      if (!name) throw new Error(t('请填写代理账户', 'Enter a proxy account'));
      const rows = await send<{ name: string; id: string }[]>({ type: 'lookupAccounts', prefix: name, limit: 5 });
      const acc = rows.find((a) => a.name.toLowerCase() === name);
      if (!acc) throw new Error(t('找不到该代理账户', 'Proxy account not found'));
      votingAccount = acc.id;
    }
    const names: Record<string, { name: string; kind: VoteKind }> = {};
    for (const x of [...info.witnesses, ...extraW]) names[x.voteId] = { name: x.name, kind: 'witness' };
    for (const x of [...info.committee, ...extraC]) names[x.voteId] = { name: x.name, kind: 'committee' };
    for (const w of info.workers) {
      const nm = w.name || w.accountName || w.id;
      if (w.voteFor) names[w.voteFor] = { name: nm, kind: 'worker' };
      if (w.voteAgainst) names[w.voteAgainst] = { name: nm, kind: 'worker' };
    }
    const diff = diffVotes(info.options.votes ?? [], votes, names);
    const kindLabel = (k: VoteKind) => k === 'witness' ? t('见证人', 'Witness') : k === 'committee' ? t('理事会', 'Committee') : t('预算项目', 'Worker');
    const line = (rows: typeof diff.added) => rows.map((r) => `${kindLabel(r.kind)} ${r.name}`).join(', ');
    const proxyFrom = isSelfVoting(info.options.voting_account, accountId) ? t('自己', 'self') : (info.proxyName || info.options.voting_account);
    const proxyTo = isSelfVoting(votingAccount, accountId) ? t('自己', 'self') : proxy.trim();
    setVoteNote(
      <div data-testid="vote-diff">
        {proxyFrom !== proxyTo ? <p className="small">{t('代理', 'Proxy')}: {proxyFrom} → {proxyTo}</p> : null}
        <p className="small">{t('新增', 'Added')}: {line(diff.added) || t('无', 'none')}</p>
        <p className="small">{t('移除', 'Removed')}: {line(diff.removed) || t('无', 'none')}</p>
      </div>,
    );
    const opts = buildVotingOptions(info.options, { votingAccount, votes });
    const packed = await propose.wrap([['account_update', {
      fee: { amount: 0, asset_id: '1.3.0' },
      account: accountId,
      new_options: opts,
      extensions: [],
    }]]);
    void flow.runPreview(packed.operations, packed.signer);
  };
  const prec = 5;
  const list = (items: VoteCandidate[], extra: VoteCandidate[], kind: 'witness' | 'committee') => {
    const seen = new Set<string>();
    const rows = [...items, ...extra].filter((x) => { if (seen.has(x.voteId)) return false; seen.add(x.voteId); return true; });
    return (
      <ul className="list vote-list" data-testid={`vote-list-${kind}`}>
        {rows.map((x) => (
          <li key={x.voteId}>
            <label className="check-row">
              <input type="checkbox" data-testid={`vote-${kind}`} checked={votes.includes(x.voteId)} onChange={() => toggle(x.voteId)} />
              <span className="grow left">
                <b>{x.name}</b>{x.active ? <span className="tag">{t('在任', 'active')}</span> : null}
                <span className="menu-sub">{t('得票', 'votes')} {formatAmount(x.totalVotes, prec)}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    );
  };

  return (
    <div className="screen" data-testid="defi-voting">
      <PageHeader title={t('投票', 'Voting')} hint={gloss(t, 'votingPower')} onBack={onBack} />
      <div className="screen-body">
        <ErrorBox error={load.error} />
        {info ? (
          <>
            <dl className="kv-list" data-testid="vote-power">
              <dt className="page-title-row">{t('投票权(含锁仓票)', 'Voting power (incl. tickets)')}<HelpTip text={gloss(t, 'votingPower')} /></dt>
              <dd>{formatAmount(info.power.total, prec)} BTS</dd>
              <dt>{t('余额 / 挂单中 / 锁仓票', 'Balance / in orders / tickets')}</dt>
              <dd>{formatAmount(info.power.balance, prec)} / {formatAmount(info.power.inOrders, prec)} / {formatAmount(info.power.tickets, prec)}</dd>
            </dl>
            <label className="ack page-title-row"><input type="checkbox" data-testid="vote-use-proxy" checked={useProxy} onChange={(e) => setUseProxy(e.target.checked)} /> {t('将投票权委托给代理', 'Delegate voting to a proxy')}<HelpTip text={gloss(t, 'votingProxy')} /></label>
            {useProxy ? (
              <label className="field"><span className="field-label">{t('代理账户', 'Proxy account')}</span>
                <input data-testid="vote-proxy" value={proxy} onChange={(e) => setProxy(e.target.value)} placeholder="account-name" spellCheck={false} />
              </label>
            ) : (
              <>
                <h3 className="defi-sub page-title-row">{t('见证人', 'Witnesses')}<HelpTip text={gloss(t, 'witness')} /></h3>
                <label className="search"><input data-testid="vote-search-witness" placeholder={t('搜索见证人', 'Search witnesses')} value={qW} onChange={(e) => setQW(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') search('witness', qW); }} /></label>
                <button type="button" className="small-btn" onClick={() => search('witness', qW)}>{t('搜索', 'Search')}</button>
                {list(info.witnesses, extraW, 'witness')}
                <h3 className="defi-sub page-title-row">{t('理事会', 'Committee')}<HelpTip text={gloss(t, 'committee')} /></h3>
                <label className="search"><input data-testid="vote-search-committee" placeholder={t('搜索理事', 'Search committee')} value={qC} onChange={(e) => setQC(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') search('committee', qC); }} /></label>
                <button type="button" className="small-btn" onClick={() => search('committee', qC)}>{t('搜索', 'Search')}</button>
                {list(info.committee, extraC, 'committee')}
                <h3 className="defi-sub page-title-row">{t('预算项目', 'Workers')}<HelpTip text={gloss(t, 'workers')} /></h3>
                <p className="small muted" data-testid="worker-budget">{t('本期剩余预算', 'Budget left this period')} {formatAmount(info.workerBudget || '0', prec)} BTS</p>
                {info.workersNote ? <p className="small warn" data-testid="workers-note">{info.workersNote}</p> : null}
                <label className="search"><input data-testid="vote-search-worker" placeholder={t('搜索预算项目', 'Search workers')} value={qWorker} onChange={(e) => { setQWorker(e.target.value); setWorkerShown(20); }} /></label>
                <ul className="list vote-list" data-testid="vote-list-worker">
                  {info.workers.filter((w) => {
                    const q = qWorker.trim().toLowerCase();
                    if (!q) return true;
                    return `${w.name} ${w.accountName ?? ''} ${w.url} ${w.voteFor} ${w.voteAgainst}`.toLowerCase().includes(q);
                  }).slice(0, workerShown).map((w) => (
                    <li key={w.id}>
                      <label className="check-row">
                        <input type="checkbox" data-testid="vote-worker" checked={votes.includes(w.voteFor)} onChange={() => toggle(w.voteFor)} />
                        <span className="grow left">
                          <b className="break">{w.name || w.accountName || t('预算项目', 'Worker')}</b>
                          {w.funded ? <span className="tag">{t('拨款中', 'funded')}</span> : null}
                          {w.phase === 'upcoming' ? <span className="tag">{t('未开始', 'upcoming')}</span> : null}
                          <span className="menu-sub break">{t('日薪', 'Daily')} {formatAmount(w.dailyPay, prec)} BTS · {t('净票', 'Net')} {formatAmount(w.netVotes, prec)}</span>
                          <span className="menu-sub break">{w.begin.slice(0, 10)} – {w.end.slice(0, 10)}{w.url ? ` · ${w.url}` : ''}</span>
                        </span>
                      </label>
                    </li>
                  ))}
                  {existingWorkerVotes(votes).filter((id) => !info.workers.some((w) => w.voteFor === id)).map((id) => {
                    const known = info.workers.find((w) => w.voteFor === id || w.voteAgainst === id);
                    const nm = known?.name || known?.accountName;
                    return (
                    <li key={id}>
                      <label className="check-row">
                        <input type="checkbox" data-testid="vote-worker-existing" checked={votes.includes(id)} onChange={() => toggle(id)} />
                        <span className="grow left">
                          <b>{nm || t('已有预算项目票', 'Existing worker vote')}</b>
                          {known?.voteAgainst === id ? <span className="menu-sub">{t('反对', 'Against')}</span> : null}
                        </span>
                      </label>
                    </li>
                    );
                  })}
                </ul>
                {info.workers.filter((w) => {
                  const q = qWorker.trim().toLowerCase();
                  if (!q) return true;
                  return `${w.name} ${w.accountName ?? ''} ${w.url} ${w.voteFor} ${w.voteAgainst}`.toLowerCase().includes(q);
                }).length > workerShown ? <button type="button" className="small-btn" data-testid="workers-more" onClick={() => setWorkerShown((n) => n + 20)}>{t('显示更多', 'Show more')}</button> : null}
              </>
            )}
          </>
        ) : load.busy ? <p className="small muted">{t('正在读取投票数据…', 'Loading voting data…')}</p> : null}
        {watchOnly ? <p className="small muted">{t('观察账户不能签名这些操作。', 'Watch-only accounts cannot sign these operations.')}</p> : null}
        <ErrorBox error={flow.previewRun.error} />
        {propose.bar}
        <button className="primary big" data-testid="vote-continue" disabled={watchOnly || flow.previewRun.busy || !info} onClick={() => void submit().catch((e) => flow.previewRun.setError(shownError(e, t)))}>{flow.previewRun.busy ? t('准备中…', 'Preparing…') : t('继续', 'Continue')}</button>
      </div>
    </div>
  );
}
