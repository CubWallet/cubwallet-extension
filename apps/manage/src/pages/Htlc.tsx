import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { chainTimePlus } from '../../../../src/lib/credit';
import { HTLC_ALGOS, algoFromVariant, generatePreimage, parsePreimageHex, preimageMatches, prepareHtlcHash, type HtlcAlgo } from '../../../../src/lib/htlc';
import { formatProposalExpiration } from '../../../../src/lib/proposal-wrap';
import { loadHtlcs, type HtlcRowView } from '../../../../src/background/extra-data';
import { AccountAvatar, AmountField, AssetPickerField, CapsuleTabs, EmptyState, Pager, TextField, useSubmitText } from '../components/ui';
import { manageChain } from '../lib/chain-client';
import { lookupAccount, lookupAsset, type AssetRef } from '../lib/data';
import { findSavedPreimage, loadSavedPreimages, savePreimage } from '../lib/htlc-store';
import { chain } from '../lib/chain';
import { useT } from '../lib/i18n';
import { clampPage, matchesQuery, pageCount, pageSlice } from '../lib/list';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';

type Tab = 'list' | 'create';

export function HtlcPage() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [tab, setTab] = useState<Tab>(s.route.mode === 'create' ? 'create' : 'list');
  const [rows, setRows] = useState<HtlcRowView[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [toName, setToName] = useState('');
  const [asset, setAsset] = useState<AssetRef | null>(null);
  const [amount, setAmount] = useState('');
  const [algo, setAlgo] = useState<HtlcAlgo>('sha256');
  const [mode, setMode] = useState<'generate' | 'hash'>('generate');
  const [hashHex, setHashHex] = useState('');
  const [preimageSize, setPreimageSize] = useState('32');
  const [hours, setHours] = useState('24');
  const [shownSecret, setShownSecret] = useState<string | null>(null);
  const [prepared, setPrepared] = useState<{ hash: [number, string]; size: number } | null>(null);
  const [savedAck, setSavedAck] = useState(false);
  const [openId, setOpenId] = useState('');
  const [preimageHex, setPreimageHex] = useState('');
  const [extendHours, setExtendHours] = useState('24');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [maxTimeout, setMaxTimeout] = useState(2592000);
  const [maxPreimage, setMaxPreimage] = useState(10240);
  const [savedRows, setSavedRows] = useState<ReturnType<typeof loadSavedPreimages>>([]);
  const [revealHash, setRevealHash] = useState('');

  useEffect(() => { if (s.route.mode === 'create') setTab('create'); else if (s.route.mode === 'list') setTab('list'); }, [s.route.mode]);
  useEffect(() => {
    void lookupAsset('BTS').then((a) => { if (a) setAsset({ id: a.id, symbol: a.symbol, precision: a.precision }); }).catch(() => {});
  }, [s.network]);
  useEffect(() => {
    void chain.db<Record<string, unknown>>('get_global_properties').then((gp) => {
      const ext = (gp?.parameters as { extensions?: { updatable_htlc_options?: { max_timeout_secs?: number; max_preimage_size?: number } } } | undefined)?.extensions;
      const opts = ext?.updatable_htlc_options;
      if (opts?.max_timeout_secs) setMaxTimeout(Number(opts.max_timeout_secs));
      if (opts?.max_preimage_size) setMaxPreimage(Number(opts.max_preimage_size));
    }).catch(() => {});
  }, [s.network]);
  useEffect(() => {
    setSavedRows(s.viewed ? loadSavedPreimages(s.network, s.viewed.id) : []);
    setRevealHash('');
  }, [s.network, s.viewed?.id, s.refreshKey, shownSecret]);
  const reload = () => {
    if (!s.viewed) { setRows([]); return; }
    void loadHtlcs(manageChain, s.viewed.id).then((r) => {
      setRows(r.rows);
      setNote(r.note.unsupported ? t('当前节点没有哈希时间锁查询接口。', 'This node has no HTLC query.') : (r.note.error ?? null));
    }, (e) => setErr((e as Error).message));
  };
  useEffect(() => { reload(); }, [s.viewed?.id, s.network, s.refreshKey]);
  useEffect(() => { setPrepared(null); setShownSecret(null); setSavedAck(false); }, [algo, preimageSize, mode]);

  const shown = useMemo(() => rows.filter((r) => matchesQuery(query, r.id, r.from, r.to, r.fromName, r.toName, r.symbol, r.assetId)), [rows, query]);
  const received = shown.filter((r) => r.role === 'to');
  const sent = shown.filter((r) => r.role === 'from');
  const pages = pageCount(shown.length);
  const safePage = clampPage(page, shown.length);

  const reveal = () => {
    setErr(null);
    try {
      if (!s.viewed) throw new Error(t('请先选择账户', 'Choose an account first'));
      const size = Number(preimageSize);
      if (!Number.isInteger(size) || size < 1 || size > maxPreimage) throw new Error(t(`原像长度须在 1–${maxPreimage} 字节`, `Preimage size must be 1–${maxPreimage} bytes`));
      const secret = generatePreimage(size);
      const parts = prepareHtlcHash({ algo, preimage: secret });
      setShownSecret(parts.preimageHex);
      setPrepared({ hash: parts.preimageHash, size: parts.preimageSize });
      setSavedAck(false);
      savePreimage(s.network, s.viewed.id, { hash: parts.preimageHash[1], preimage: parts.preimageHex!, algo, size: parts.preimageSize, savedAt: new Date().toISOString() });
    } catch (e) { setErr((e as Error).message); }
  };

  const create = async () => {
    if (!s.viewed) return;
    setBusy(true); setErr(null);
    try {
      const to = await lookupAccount(toName);
      if (!to) throw new Error(t('找不到收款账户', 'Recipient not found'));
      if (to.id === s.viewed.id) throw new Error(t('收款人不能是自己', 'Recipient must be someone else'));
      if (!asset) throw new Error(t('请选择资产', 'Choose an asset'));
      const secs = Math.round(Number(hours) * 3600);
      if (!Number.isFinite(Number(hours)) || secs <= 0) throw new Error(t('超时时间无效', 'Timeout is invalid'));
      if (secs > maxTimeout) throw new Error(t(`超时最长 ${Math.floor(maxTimeout / 86400)} 天`, `Timeout can be at most ${Math.floor(maxTimeout / 86400)} days`));
      const sizeNum = Number(preimageSize);
      if (!Number.isInteger(sizeNum) || sizeNum < 1 || sizeNum > maxPreimage) throw new Error(t(`原像长度须在 1–${maxPreimage} 字节`, `Preimage size must be 1–${maxPreimage} bytes`));
      let hash: [number, string];
      let size: number;
      if (mode === 'generate') {
        if (!prepared || !shownSecret) throw new Error(t('请先生成原像', 'Generate a preimage first'));
        if (!savedAck) throw new Error(t('请先确认已保存原像。原像只留在本机浏览器。', 'Confirm you saved the preimage. It stays in this browser only.'));
        hash = prepared.hash;
        size = prepared.size;
      } else {
        const parts = prepareHtlcHash({ algo, hashHex, preimageSize: sizeNum });
        hash = parts.preimageHash;
        size = parts.preimageSize;
      }
      await s.sign([['htlc_create', {
        fee: FEE, from: s.viewed.id, to: to.id,
        amount: { amount: parseAmount(amount, asset.precision).toString(), asset_id: asset.id },
        preimage_hash: hash, preimage_size: size, claim_period_seconds: secs, extensions: [],
      }]]);
      setToName(''); setAmount(''); setHashHex(''); setHours('24'); setPrepared(null); setShownSecret(null); setSavedAck(false);
      reload();
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const redeem = async (row: HtlcRowView) => {
    if (!s.viewed) return;
    setBusy(true); setErr(null);
    try {
      const pre = parsePreimageHex(preimageHex);
      const a = algoFromVariant(row.hashVariant);
      if (a && !preimageMatches(a, pre, row.hashHex, row.preimageSize)) throw new Error(t('原像与该哈希时间锁的哈希或长度不一致', 'Preimage does not match this HTLC hash or length'));
      await s.sign([['htlc_redeem', { fee: FEE, htlc_id: row.id, redeemer: s.viewed.id, preimage: preimageHex.trim().toLowerCase(), extensions: [] }]]);
      setOpenId('');
      reload();
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const extend = async (row: HtlcRowView) => {
    if (!s.viewed) return;
    setBusy(true); setErr(null);
    try {
      const secs = Math.round(Number(extendHours) * 3600);
      if (!Number.isInteger(secs) || secs <= 0) throw new Error(t('延长时间无效', 'Extension is invalid'));
      if (secs > maxTimeout) throw new Error(t(`延长最长 ${Math.floor(maxTimeout / 86400)} 天`, `Extension can be at most ${Math.floor(maxTimeout / 86400)} days`));
      await s.sign([['htlc_extend', { fee: FEE, htlc_id: row.id, update_issuer: s.viewed.id, seconds_to_add: secs, extensions: [] }]]);
      setOpenId('');
      reload();
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const openRow = (row: HtlcRowView) => {
    setOpenId(openId === row.id ? '' : row.id);
    setErr(null);
    if (row.role === 'to' && s.viewed) {
      const saved = findSavedPreimage(s.network, s.viewed.id, row.hashHex);
      setPreimageHex(saved?.preimage ?? '');
    }
  };

  const renderRows = (list: HtlcRowView[], empty: string, testid: string) => (
    <div className="stack" data-testid={testid}>
      {list.length === 0 ? <p className="muted">{empty}</p> : pageSlice(list, safePage).map((r) => (
        <div key={r.id + r.role} className="subcard" data-testid="htlc-row">
          <div className="hero-id">
            <AccountAvatar name={(r.role === 'from' ? r.toName : r.fromName) || r.id} size={36} />
            <div>
              <div className="row-title">{r.role === 'from' ? t('我锁定给', 'I locked for') : t('锁给我', 'Locked for me')} {r.role === 'from' ? (r.toName || r.to) : (r.fromName || r.from)}</div>
              <div className="row-sub">{formatAmount(r.amount, r.precision)} {r.symbol || r.assetId} · {r.id} · {t('到期', 'Expires')} {formatProposalExpiration(r.expiration).local}</div>
            </div>
          </div>
          <div className="row-actions">
            <button type="button" className="ghost" onClick={() => openRow(r)}>{r.role === 'to' ? t('兑付', 'Redeem') : t('延长', 'Extend')}</button>
          </div>
          {openId === r.id && r.role === 'to' ? (
            <div className="stack" data-testid="htlc-redeem-form">
              <TextField label={t('原像（十六进制）', 'Preimage (hex)')} value={preimageHex} onChange={setPreimageHex} testid="htlc-preimage" />
              <p className="warn" data-testid="htlc-redeem-warn">{t('兑付会把原像写上链，之后任何人都能看到。原像在兑付前不会离开本机。', 'Redeeming publishes the preimage on chain, where anyone can read it. Until then it stays on this device.')}</p>
              <div className="actions"><button type="button" className="primary" data-testid="htlc-action-go" disabled={!s.canSign || busy} onClick={() => void redeem(r)}>{submitText}</button></div>
            </div>
          ) : null}
          {openId === r.id && r.role === 'from' ? (
            <div className="stack" data-testid="htlc-extend-form">
              <AmountField label={t('延长（小时）', 'Extend by (hours)')} value={extendHours} onChange={setExtendHours} testid="htlc-extend-hours" hint={t('延长只改超时，不暴露原像。', 'Extending only changes the timeout and does not reveal the preimage.')} />
              <div className="actions"><button type="button" className="primary" data-testid="htlc-action-go" disabled={!s.canSign || busy} onClick={() => void extend(r)}>{submitText}</button></div>
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );

  return (
    <div className="stack" data-testid="page-htlc">
      <section className="card">
        <div className="page-head"><h2>{t('哈希时间锁', 'Hash time lock')}</h2></div>
        <CapsuleTabs value={tab} onChange={setTab} items={[['list', t('我的列表', 'My locks')], ['create', t('创建', 'Create')]]} testid="htlc-tabs" />
        <p className="muted">{t('原像只在本机浏览器生成和保存，不会上传到任何服务器。兑付时原像会写上链，这是领取资金所必需的。', 'The preimage is generated and stored only in this browser and is never uploaded. Redeeming publishes the preimage on chain, which is required to claim the funds.')}</p>
      </section>
      {tab === 'list' ? (
        <section className="card stack">
          <TextField label={t('搜索', 'Search')} value={query} onChange={(v) => { setQuery(v); setPage(0); }} placeholder={t('1.16.x / 账户', '1.16.x / account')} />
          {note ? <div className="banner">{note}</div> : null}
          {shown.length === 0 ? <EmptyState text={t('没有进行中的哈希时间锁。', 'No open hash time locks.')} action={t('去创建', 'Create one')} onAction={() => setTab('create')} testid="htlc-empty" /> : null}
          <h3>{t('我收到的（可兑付）', 'Received (can redeem)')}</h3>
          {renderRows(received, t('没有锁给当前账户的哈希时间锁。', 'No hash time locks are waiting for this account.'), 'htlc-received')}
          <h3>{t('我发出的（可延长）', 'Sent (can extend)')}</h3>
          {renderRows(sent, t('当前账户没有发出中的哈希时间锁。', 'This account has no outgoing hash time locks.'), 'htlc-sent')}
          <Pager page={safePage} pages={pages} onChange={setPage} />
          <h3>{t('本机保存的原像', 'Preimages saved in this browser')}</h3>
          <p className="small muted">{t('只显示当前账户在当前网络下保存的原像。明文默认隐藏。', 'Only preimages saved for this account on this network are shown. Plaintext stays hidden until you reveal it.')}</p>
          {savedRows.length === 0 ? <p className="muted">{t('本机还没有为当前账户保存原像。', 'No preimage is saved for this account in this browser yet.')}</p> : savedRows.map((row) => (
            <div key={row.hash} className="secret-box" data-testid="htlc-saved-row">
              <div className="row-sub">{row.algo} · {row.size} {t('字节', 'bytes')} · {row.savedAt}</div>
              {revealHash === row.hash ? <p className="mono-secret">{row.preimage}</p> : <p className="secret-mask">••••••••••••••••</p>}
              <div className="row-actions">
                <button type="button" className="ghost" data-testid="htlc-show-preimage" onClick={() => setRevealHash(revealHash === row.hash ? '' : row.hash)}>{revealHash === row.hash ? t('隐藏', 'Hide') : t('显示', 'Show')}</button>
                <button type="button" className="ghost" onClick={() => void navigator.clipboard.writeText(row.preimage)}>{t('复制原像', 'Copy preimage')}</button>
              </div>
            </div>
          ))}
          {err ? <div className="banner bad">{err}</div> : null}
        </section>
      ) : null}
      {tab === 'create' ? (
        <section className="card stack">
          <TextField label={t('收款账户', 'Recipient')} value={toName} onChange={setToName} testid="htlc-to" />
          <AssetPickerField label={t('资产', 'Asset')} value={asset} onChange={setAsset} testid="htlc-asset" />
          <AmountField label={t('数量', 'Amount')} value={amount} onChange={setAmount} unit={asset?.symbol} icon={asset?.symbol} testid="htlc-amount" />
          <CapsuleTabs value={algo} onChange={setAlgo} items={HTLC_ALGOS.map((a) => [a.id, a.zh] as [HtlcAlgo, string])} />
          <CapsuleTabs value={mode} onChange={setMode} items={[['generate', t('本地生成原像', 'Generate preimage locally')], ['hash', t('我已有哈希', 'I have a hash')]]} />
          <AmountField label={t('原像长度（字节）', 'Preimage size (bytes)')} value={preimageSize} onChange={setPreimageSize} testid="htlc-size" hint={t(`最长 ${maxPreimage} 字节`, `At most ${maxPreimage} bytes`)} />
          {mode === 'hash' ? <TextField label={t('原像哈希（十六进制）', 'Preimage hash (hex)')} value={hashHex} onChange={setHashHex} testid="htlc-hash" /> : (
            <>
              <div className="actions"><button type="button" className="ghost" data-testid="htlc-reveal" onClick={reveal}>{t('生成并保存在本机', 'Generate and save locally')}</button></div>
              {shownSecret ? (
                <div className="secret-box" data-testid="htlc-secret">
                  <b>{t('原像（只保存在本机浏览器）', 'Preimage (stored only in this browser)')}</b>
                  <p className="mono-secret">{shownSecret}</p>
                  <p className="small">{t('创建交易只包含哈希。请另外离线保存原像。丢失后无法兑付。', 'The create transaction contains the hash only. Also save the preimage offline. A lost preimage cannot redeem the lock.')}</p>
                  <button type="button" className={`pick-row ${savedAck ? 'on' : ''}`} data-testid="htlc-saved" onClick={() => setSavedAck((v) => !v)}>
                    <span className={`check-dot ${savedAck ? 'on' : ''}`}>{savedAck ? '✓' : ''}</span>
                    <div className="row-title">{t('我已保存原像', 'I have saved the preimage')}</div>
                  </button>
                </div>
              ) : null}
            </>
          )}
          <AmountField label={t('超时（小时）', 'Timeout (hours)')} value={hours} onChange={setHours} testid="htlc-hours" hint={`${t('最长', 'At most')} ${Math.floor(maxTimeout / 3600)} ${t('小时', 'hours')} · ${t('到期时间约', 'Expires about')} ${formatProposalExpiration(chainTimePlus(Math.round((Number(hours) || 0) * 3600))).local}`} />
          {err ? <div className="banner bad">{err}</div> : null}
          <div className="actions"><button type="button" className="primary" data-testid="htlc-create-go" disabled={!s.canSign || busy} onClick={() => void create()}>{submitText}</button></div>
        </section>
      ) : null}
    </div>
  );
}
