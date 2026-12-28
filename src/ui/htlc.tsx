import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { HelpTip, PageHeader, TxSuccess } from './kit';
import { gloss } from '../lib/glossary';
import { formatAmount, parseAmount, shownError } from '../lib/amount';
import { localizeError } from '../lib/error-en';
import { HTLC_ALGOS, algoFromVariant, generatePreimage, parsePreimageHex, preimageMatches, prepareHtlcHash, type HtlcAlgo } from '../lib/htlc';
import { chainTimePlus } from '../lib/credit';
import { formatProposalExpiration } from '../lib/proposal-wrap';
import type { HtlcRowView } from '../background/extra-data';
import type { BalanceView, WalletState } from '../lib/messages';
import { ConfirmOps, useOpsFlow } from './ops-flow';
import { usePropose } from './propose';

type Tab = 'list' | 'create' | 'redeem' | 'extend';

export function HtlcScreen({ state, accountId, watchOnly, onBack }: { state: WalletState; accountId: string; watchOnly: boolean; onBack: () => void }) {
  const t = useT();
  const { lang } = usePrefs();
  const explorer = useExplorer(state.network);
  const flow = useOpsFlow(accountId);
  const propose = usePropose(accountId, state.accounts.filter((a) => a.network === state.network));
  const load = useAsync();
  const [tab, setTab] = useState<Tab>('list');
  const [confirmNote, setConfirmNote] = useState<React.ReactNode>(null);
  const [rows, setRows] = useState<HtlcRowView[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [balances, setBalances] = useState<BalanceView[]>([]);
  const [toName, setToName] = useState('');
  const [assetId, setAssetId] = useState('1.3.0');
  const [amount, setAmount] = useState('');
  const [algo, setAlgo] = useState<HtlcAlgo>('sha256');
  const [mode, setMode] = useState<'generate' | 'hash'>('generate');
  const [hashHex, setHashHex] = useState('');
  const [preimageSize, setPreimageSize] = useState('32');
  const [hours, setHours] = useState('24');
  const [shownSecret, setShownSecret] = useState<string | null>(null);
  const [prepared, setPrepared] = useState<{ hash: [number, string]; size: number } | null>(null);
  const [savedAck, setSavedAck] = useState(false);
  const [htlcId, setHtlcId] = useState('');
  const [preimageHex, setPreimageHex] = useState('');
  const [extendHours, setExtendHours] = useState('24');

  const reload = () => load.run(async () => {
    const r = await send<{ rows: HtlcRowView[]; note: { unsupported: boolean; error?: string } }>({ type: 'getHtlcs', accountId });
    setRows(r.rows);
    setNote(r.note.unsupported ? t('当前节点没有 HTLC 查询接口,仍可手动填写 ID。', 'This node has no HTLC query. You can still enter an id.') : (r.note.error ? localizeError(r.note.error, lang) : null));
  });
  useEffect(() => { void reload(); void send<BalanceView[]>({ type: 'getBalances', accountId }).then(setBalances, () => setBalances([])); }, [accountId]);
  useEffect(() => { setPrepared(null); setShownSecret(null); setSavedAck(false); }, [algo, preimageSize, mode]);
  useEffect(() => {
    if (tab !== 'create') { setPrepared(null); setShownSecret(null); setSavedAck(false); }
  }, [tab]);
  const asset = balances.find((b) => b.asset_id === assetId) ?? balances[0] ?? { asset_id: '1.3.0', symbol: 'BTS', precision: 5, amount: '0' };

  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={t('HTLC 已提交', 'HTLC submitted')} message={t('交易已提交。原像只保存在你刚才看到的页面上,钱包不会再显示它。', 'Submitted. The preimage existed only on the page you just saw; the wallet will not show it again.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={() => { flow.setStep('form'); setShownSecret(null); setSavedAck(false); void reload(); }} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  const leaveForm = () => { setPrepared(null); setShownSecret(null); setSavedAck(false); setConfirmNote(null); flow.backToForm(); };
  if (flow.step === 'confirm' && flow.preview) {
    return <ConfirmOps title={t('确认 HTLC', 'Confirm HTLC')} preview={flow.preview} operations={flow.ops} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={state.accounts.find((a) => a.id === accountId)?.name ?? ''} requiresOwner={flow.preview.requiresOwner} onBack={leaveForm} onSubmit={flow.runExecute} details={confirmNote} />;
  }

  const create = async () => {
    const name = toName.trim().toLowerCase();
    const rowsA = await send<{ name: string; id: string }[]>({ type: 'lookupAccounts', prefix: name, limit: 5 });
    const to = rowsA.find((a) => a.name.toLowerCase() === name);
    if (!to) throw new Error(t('找不到收款账户', 'Recipient not found'));
    if (to.id === accountId) throw new Error(t('收款人不能是自己', 'Recipient must be someone else'));
    const secs = Math.round(Number(hours) * 3600);
    if (!Number.isFinite(Number(hours)) || secs <= 0) throw new Error(t('超时时间无效', 'Timeout is invalid'));
    let hash: [number, string];
    let size: number;
    if (mode === 'generate') {
      if (!prepared || !shownSecret) throw new Error(t('请先生成原像', 'Generate a preimage first'));
      if (!savedAck) throw new Error(t('请先勾选已保存原像,再继续。原像不会被发送。', 'Confirm you saved the preimage, then continue. It is not sent.'));
      hash = prepared.hash;
      size = prepared.size;
    } else {
      const parts = prepareHtlcHash({ algo, hashHex, preimageSize: Number(preimageSize) });
      hash = parts.preimageHash;
      size = parts.preimageSize;
    }
    const algoMeta = HTLC_ALGOS.find((a) => a.id === algo);
    setConfirmNote(
      <div data-testid="htlc-confirm-hash">
        <p className="small">{t('创建交易只包含哈希,不包含原像。', 'The create transaction contains the hash only, not the preimage.')}</p>
        <dl className="kv-list">
          <dt>{t('算法', 'Algorithm')}</dt><dd>{algoMeta ? t(algoMeta.zh, algoMeta.en) : algo}</dd>
          <dt>{t('哈希', 'Hash')}</dt><dd className="mono-secret">{hash[1]}</dd>
        </dl>
      </div>,
    );
    const packed = await propose.wrap([['htlc_create', {
      fee: { amount: 0, asset_id: '1.3.0' },
      from: accountId,
      to: to.id,
      amount: { amount: parseAmount(amount, asset.precision).toString(), asset_id: asset.asset_id },
      preimage_hash: hash,
      preimage_size: size,
      claim_period_seconds: secs,
      extensions: [],
    }]]);
    void flow.runPreview(packed.operations, packed.signer);
  };

  const reveal = () => {
    try {
      const size = Number(preimageSize);
      const secret = generatePreimage(size);
      const parts = prepareHtlcHash({ algo, preimage: secret });
      setShownSecret(parts.preimageHex);
      setPrepared({ hash: parts.preimageHash, size: parts.preimageSize });
      setSavedAck(false);
    } catch (e) {
      flow.previewRun.setError(shownError(e, t));
    }
  };

  const assertHtlc = async (id: string) => {
    if (!/^1\.16\.\d+$/.test(id)) throw new Error(t('HTLC ID 格式不正确', 'HTLC id is not valid'));
    if (rows.some((r) => r.id === id)) return;
    try { await send({ type: 'getChainObject', id }); }
    catch { throw new Error(t('链上没有这个 HTLC', 'This HTLC does not exist on chain')); }
  };
  const redeem = async () => {
    await assertHtlc(htlcId.trim());
    const row = rows.find((r) => r.id === htlcId.trim());
    const pre = parsePreimageHex(preimageHex);
    if (row) {
      const a = algoFromVariant(row.hashVariant);
      if (a && !preimageMatches(a, pre, row.hashHex, row.preimageSize)) throw new Error(t('原像与该 HTLC 的哈希或长度不一致', 'Preimage does not match this HTLC hash or length'));
    }
    setConfirmNote(<p className="warn" data-testid="htlc-redeem-warn">{t('兑付会把原像写上链,之后任何人都能看到。', 'Redeeming publishes the preimage on chain, where anyone can read it.')}</p>);
    const packed = await propose.wrap([['htlc_redeem', {
      fee: { amount: 0, asset_id: '1.3.0' },
      htlc_id: htlcId.trim(),
      redeemer: accountId,
      preimage: preimageHex.trim().toLowerCase(),
      extensions: [],
    }]]);
    void flow.runPreview(packed.operations, packed.signer);
  };

  const extend = async () => {
    await assertHtlc(htlcId.trim());
    const secs = Math.round(Number(extendHours) * 3600);
    if (!Number.isInteger(secs) || secs <= 0) throw new Error(t('延长时间无效', 'Extension is invalid'));
    setConfirmNote(<p className="small" data-testid="htlc-extend-note">{t('延长只改超时,不暴露原像。', 'Extending only changes the timeout and does not reveal the preimage.')}</p>);
    const packed = await propose.wrap([['htlc_extend', {
      fee: { amount: 0, asset_id: '1.3.0' },
      htlc_id: htlcId.trim(),
      update_issuer: accountId,
      seconds_to_add: secs,
      extensions: [],
    }]]);
    void flow.runPreview(packed.operations, packed.signer);
  };

  return (
    <div className="screen" data-testid="defi-htlc">
      <PageHeader title={t('哈希时间锁', 'HTLC')} hint={gloss(t, 'htlc')} onBack={onBack} />
      <div className="screen-body">
        <div className="seg-tabs wrap" data-testid="htlc-tabs">
          {([['list', t('列表', 'List')], ['create', t('创建', 'Create')], ['redeem', t('兑付', 'Redeem')], ['extend', t('延长', 'Extend')]] as const).map(([k, lab]) => (
            <button type="button" key={k} className={`seg ${tab === k ? 'active' : ''}`} data-testid={`htlc-tab-${k}`} onClick={() => setTab(k)}>{lab}</button>
          ))}
        </div>
        <ErrorBox error={load.error} />
        {note ? <div className="warn" data-testid="htlc-note">{note}</div> : null}
        {tab === 'list' ? (
          <ul className="card-list" data-testid="htlc-list">
            {rows.length === 0 ? <li className="empty-card">{t('没有进行中的 HTLC', 'No open HTLCs')}</li> : null}
            {rows.map((r) => (
              <li key={r.id + r.role} data-testid="htlc-row">
                <span className="grow">
                  <b>{r.role === 'from' ? t('我锁定给', 'I locked for') : t('锁给我', 'Locked for me')} {r.role === 'from' ? (r.toName || r.to) : (r.fromName || r.from)}</b>
                  <span className="menu-sub">{formatAmount(r.amount, r.precision)} {r.symbol || r.assetId}</span>
                  <span className="menu-sub">{t('到期', 'Expires')} {formatProposalExpiration(r.expiration).local} · {t('原像', 'Preimage')} {r.preimageSize} {t('字节', 'bytes')}</span>
                </span>
                <button type="button" className="small-btn" onClick={() => { setHtlcId(r.id); setTab(r.role === 'to' ? 'redeem' : 'extend'); }}>{r.role === 'to' ? t('兑付', 'Redeem') : t('延长', 'Extend')}</button>
              </li>
            ))}
          </ul>
        ) : null}
        {tab === 'create' ? (
          <>
            <label className="field"><span className="field-label">{t('收款账户', 'Recipient')}</span>
              <input data-testid="htlc-to" value={toName} onChange={(e) => setToName(e.target.value)} spellCheck={false} placeholder="account-name" /></label>
            <label className="field"><span className="field-label">{t('资产', 'Asset')}</span>
              <select data-testid="htlc-asset" value={asset.asset_id} onChange={(e) => setAssetId(e.target.value)}>
                {(balances.length ? balances : [asset]).map((b) => <option key={b.asset_id} value={b.asset_id}>{b.symbol}</option>)}
              </select></label>
            <label className="field"><span className="field-label">{t('数量', 'Amount')}</span>
              <input data-testid="htlc-amount" value={amount} onChange={(e) => setAmount(e.target.value.trim())} inputMode="decimal" /></label>
            <label className="field"><span className="field-label">{t('哈希算法', 'Hash algorithm')}</span>
              <select data-testid="htlc-algo" value={algo} onChange={(e) => setAlgo(e.target.value as HtlcAlgo)}>
                {HTLC_ALGOS.map((a) => <option key={a.id} value={a.id}>{t(a.zh, a.en)}</option>)}
              </select></label>
            <div className="seg-pills">
              <button type="button" className={mode === 'generate' ? 'pill on' : 'pill'} data-testid="htlc-gen" onClick={() => setMode('generate')}>{t('本地生成原像', 'Generate preimage locally')}</button>
              <button type="button" className={mode === 'hash' ? 'pill on' : 'pill'} data-testid="htlc-hash-mode" onClick={() => setMode('hash')}>{t('我已有哈希', 'I have a hash')}</button>
            </div>
            <label className="field"><span className="field-label page-title-row">{t('原像长度(字节)', 'Preimage size (bytes)')}<HelpTip text={gloss(t, 'htlcPreimage')} /></span>
              <input data-testid="htlc-size" value={preimageSize} onChange={(e) => setPreimageSize(e.target.value.trim())} inputMode="numeric" /></label>
            {mode === 'hash' ? (
              <label className="field"><span className="field-label">{t('原像哈希(十六进制)', 'Preimage hash (hex)')}</span>
                <input data-testid="htlc-hash" value={hashHex} onChange={(e) => setHashHex(e.target.value.trim())} spellCheck={false} /></label>
            ) : (
              <>
                <button type="button" data-testid="htlc-reveal" onClick={reveal}>{t('生成并显示原像', 'Generate and show preimage')}</button>
                {shownSecret ? (
                  <div className="secret-box" data-testid="htlc-secret">
                    <b>{t('原像(离开此页后会清除)', 'Preimage (cleared when you leave this page)')}</b>
                    <p className="mono-secret">{shownSecret}</p>
                    <p className="small">{t('原像会一直显示在创建页,直到你切换页面或从确认页返回。请先保存。钱包不会发送原像,丢失后无法兑付。', 'The preimage stays on this form until you switch away or go back from confirmation. Save it first. The wallet never sends it, and a lost preimage cannot redeem the HTLC.')}</p>
                    <label className="check-line"><input type="checkbox" data-testid="htlc-saved" checked={savedAck} onChange={(e) => setSavedAck(e.target.checked)} /> {t('我已离线保存原像', 'I have saved the preimage offline')}</label>
                  </div>
                ) : null}
              </>
            )}
            <label className="field"><span className="field-label">{t('超时(小时)', 'Timeout (hours)')}</span>
              <input data-testid="htlc-hours" value={hours} onChange={(e) => setHours(e.target.value.trim())} inputMode="decimal" />
              <span className="hint" data-testid="htlc-expiry">{t('到期时间约', 'Expires about')} {formatProposalExpiration(chainTimePlus(Math.round((Number(hours) || 0) * 3600))).local}</span>
            </label>
            {propose.bar}
            <ErrorBox error={flow.previewRun.error} />
            <button className="primary big" data-testid="htlc-create-go" disabled={watchOnly || flow.previewRun.busy || !amount || !toName || (mode === 'generate' && (!shownSecret || !savedAck))} onClick={() => void create().catch((e) => { flow.previewRun.setError(shownError(e, t)); })}>{t('继续', 'Continue')}</button>
          </>
        ) : null}
        {tab === 'redeem' || tab === 'extend' ? (
          <>
            <label className="field"><span className="field-label">{t('HTLC ID', 'HTLC id')}</span>
              <input data-testid="htlc-id" value={htlcId} onChange={(e) => setHtlcId(e.target.value.trim())} placeholder="1.16.…" spellCheck={false} /></label>
            {tab === 'redeem' ? (
              <label className="field"><span className="field-label">{t('原像(十六进制)', 'Preimage (hex)')}</span>
                <input data-testid="htlc-preimage" value={preimageHex} onChange={(e) => setPreimageHex(e.target.value.trim())} spellCheck={false} />
                <span className="hint">{t('兑付时原像会上链,这是领取资金所必需的。', 'Redeeming publishes the preimage. That is required to claim the funds.')}</span>
              </label>
            ) : (
              <label className="field"><span className="field-label">{t('延长(小时)', 'Extend by (hours)')}</span>
                <input data-testid="htlc-extend-hours" value={extendHours} onChange={(e) => setExtendHours(e.target.value.trim())} inputMode="decimal" /></label>
            )}
            {propose.bar}
            <ErrorBox error={flow.previewRun.error} />
            <button className="primary big" data-testid="htlc-action-go" disabled={watchOnly || flow.previewRun.busy || !htlcId || (tab === 'redeem' && !preimageHex)} onClick={() => void (tab === 'redeem' ? redeem() : extend()).catch((e) => { flow.previewRun.setError(shownError(e, t)); })}>{t('继续', 'Continue')}</button>
          </>
        ) : null}
      </div>
    </div>
  );
}
