import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { ChainIdNote, HelpTip, PageHeader, TxSuccess } from './kit';
import { flagGloss, gloss } from '../lib/glossary';
import { formatAmount } from '../lib/amount';
import { ASSET_FLAG_BITS } from '../lib/asset-info';
import {
  ALL_PERMISSION_MASK, NEW_ASSET_PLACEHOLDER, UIA_PERMISSION_MASK,
  assetErrorText, assetUpdateDiff,
  buildAssetClaimFees, buildAssetClaimPool, buildAssetCreate, buildAssetFundFeePool, buildAssetIssue,
  buildAssetPublishFeed, buildAssetReserve, buildAssetUpdate, buildAssetUpdateBitasset, buildAssetUpdateFeedProducers,
  buildAssetUpdateIssuer, wholeToSat, type AssetOptionsInput, type BitassetOptionsInput,
} from '../lib/asset-ops';
import type { IssuerAssetView, WalletState } from '../lib/messages';
import type { Nav } from './nav';
import { ConfirmOps, useOpsFlow } from './ops-flow';
import { usePropose } from './propose';

const UIA_BITS = ASSET_FLAG_BITS.filter((b) => (b.bit & UIA_PERMISSION_MASK) !== 0);

export function AssetIssuerScreen({ state, nav, assetId }: { state: WalletState; nav: Nav; assetId?: string }) {
  const t = useT();
  const account = state.accounts.find((a) => a.id === state.selectedAccountId);
  const creating = !assetId || assetId === 'create';
  if (!account) {
    return (
      <div className="screen" data-testid="asset-tools">
        <PageHeader title={t('资产工具', 'Asset tools')} onBack={nav.back} />
        <div className="screen-body"><p className="muted">{t('请先添加账户。', 'Add an account first.')}</p></div>
      </div>
    );
  }
  return creating
    ? <CreateAsset state={state} accountId={account.id} watchOnly={account.watchOnly} onBack={nav.back} />
    : <ManageAsset state={state} accountId={account.id} watchOnly={account.watchOnly} assetId={assetId} onBack={nav.back} onCreate={() => nav.go('asset-tools', 'create')} />;
}

function CreateAsset({ state, accountId, watchOnly, onBack }: { state: WalletState; accountId: string; watchOnly: boolean; onBack: () => void }) {
  const t = useT();
  const explorer = useExplorer(state.network);
  const flow = useOpsFlow(accountId);
  const propose = usePropose(accountId, state.accounts.filter((a) => a.network === state.network));
  const [symbol, setSymbol] = useState('');
  const [precision, setPrecision] = useState('4');
  const [supply, setSupply] = useState('1000000');
  const [desc, setDesc] = useState('');
  const [feePct, setFeePct] = useState('0');
  const [cer, setCer] = useState('1');
  const [mpa, setMpa] = useState(false);
  const [perms, setPerms] = useState(0x01);
  const [flags, setFlags] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const { lang } = usePrefs();
  const caught = (fn: () => Promise<void> | void) => { setErr(null); void Promise.resolve().then(fn).catch((e) => setErr(assetErrorText(e, lang))); };
  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={t('创建资产已提交', 'Asset creation submitted')} message={t('交易已提交。手续费已在确认页显示。', 'Submitted. The fee was shown on the confirmation page.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={onBack} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (flow.step === 'confirm' && flow.preview) {
    return <ConfirmOps title={t('确认创建资产', 'Confirm asset creation')} preview={flow.preview} operations={flow.ops} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={state.accounts.find((a) => a.id === accountId)?.name ?? ''} requiresOwner={flow.preview.requiresOwner} onBack={flow.backToForm} onSubmit={flow.runExecute} headline={t(`创建资产 ${symbol.toUpperCase()}`, `Create asset ${symbol.toUpperCase()}`)} />;
  }
  const toggle = (bit: number, on: boolean, which: 'p' | 'f') => {
    const set = which === 'p' ? setPerms : setFlags;
    const cur = which === 'p' ? perms : flags;
    set(on ? cur | bit : cur & ~bit);
    if (which === 'p' && !on) setFlags((f) => f & ~bit);
  };
  const submit = async () => {
    const prec = Number(precision);
    const maxSupply = wholeToSat(supply, prec);
    const feeHundredths = Math.round(Number(feePct) * 100);
    const quote = wholeToSat(cer || '1', 5);
    const options: AssetOptionsInput = {
      maxSupply, marketFeePercent: feeHundredths, maxMarketFee: maxSupply,
      issuerPermissions: perms, flags, description: desc.trim(),
      coreExchangeRate: { base: { amount: (10n ** BigInt(prec)).toString(), asset_id: NEW_ASSET_PLACEHOLDER }, quote: { amount: quote.toString(), asset_id: '1.3.0' } },
    };
    const bitasset: BitassetOptionsInput | null = mpa ? {
      feedLifetimeSec: 86400, minimumFeeds: 1, forceSettlementDelaySec: 86400,
      forceSettlementOffsetPercent: 0, maximumForceSettlementVolume: 2000, shortBackingAsset: '1.3.0',
      maintenanceCollateralRatio: 1750, maximumShortSqueezeRatio: 1500, initialCollateralRatio: 1750,
    } : null;
    const built = buildAssetCreate({ issuer: accountId, symbol, precision: prec, options, bitasset, predictionMarket: false });
    const packed = await propose.wrap([['asset_create', built[1]]]);
    void flow.runPreview(packed.operations, packed.signer);
  };
  return (
    <div className="screen" data-testid="asset-create">
      <PageHeader title={t('创建资产', 'Create asset')} hint={t('3 个字符的符号手续费很高,4 个字符次之,更长的符号更便宜。确认页会显示节点计算的实际手续费。', 'A 3-character symbol has a very high fee, 4 characters less so, and longer symbols are cheaper. The confirmation page shows the fee the node calculated.')} onBack={onBack} />
      <div className="screen-body">
        <label className="field"><span className="field-label">{t('符号', 'Symbol')}</span>
          <input data-testid="asset-symbol" value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} placeholder="MY.COIN" spellCheck={false} /></label>
        <div className="field-row">
          <label className="field grow"><span className="field-label page-title-row">{t('精度 0–12', 'Precision 0–12')}<HelpTip text={gloss(t, 'precision')} /></span>
            <input data-testid="asset-precision" value={precision} onChange={(e) => setPrecision(e.target.value.trim())} inputMode="numeric" /></label>
          <label className="field grow"><span className="field-label page-title-row">{t('最大供应量', 'Max supply')}<HelpTip text={gloss(t, 'maxSupply')} /></span>
            <input data-testid="asset-supply" value={supply} onChange={(e) => setSupply(e.target.value.trim())} inputMode="decimal" /></label>
        </div>
        <label className="field"><span className="field-label">{t('描述', 'Description')}</span>
          <input data-testid="asset-desc" value={desc} onChange={(e) => setDesc(e.target.value)} /></label>
        <div className="field-row">
          <label className="field grow"><span className="field-label page-title-row">{t('市场手续费 %', 'Market fee %')}<HelpTip text={gloss(t, 'marketFee')} /></span>
            <input data-testid="asset-fee" value={feePct} onChange={(e) => setFeePct(e.target.value.trim())} inputMode="decimal" /></label>
          <label className="field grow"><span className="field-label page-title-row">{t('1 资产兑换多少 BTS', 'BTS per 1 asset')}<HelpTip text={gloss(t, 'coreRate')} /></span>
            <input data-testid="asset-cer" value={cer} onChange={(e) => setCer(e.target.value.trim())} inputMode="decimal" /></label>
        </div>
        <label className="check-line page-title-row"><input type="checkbox" data-testid="asset-mpa" checked={mpa} onChange={(e) => { setMpa(e.target.checked); if (!e.target.checked) setPerms((p) => p & UIA_PERMISSION_MASK); }} /> {t('创建智能资产(抵押稳定币)', 'Create a smartcoin (bitasset)')}<HelpTip text={gloss(t, 'smartcoin')} /></label>
        <BitBoxes bits={mpa ? ASSET_FLAG_BITS.filter((b) => (b.bit & ALL_PERMISSION_MASK) !== 0) : UIA_BITS} perms={perms} flags={flags} onPerm={(bit, on) => toggle(bit, on, 'p')} onFlag={(bit, on) => toggle(bit, on, 'f')} locked={new Set()} />
        {propose.bar}
        <ErrorBox error={err || flow.previewRun.error} />
        <button className="primary big" data-testid="asset-create-go" disabled={watchOnly || flow.previewRun.busy} onClick={() => caught(submit)}>{flow.previewRun.busy ? t('准备中…', 'Preparing…') : t('继续', 'Continue')}</button>
      </div>
    </div>
  );
}

function ManageAsset({ state, accountId, watchOnly, assetId, onBack, onCreate }: { state: WalletState; accountId: string; watchOnly: boolean; assetId: string; onBack: () => void; onCreate: () => void }) {
  const t = useT();
  const explorer = useExplorer(state.network);
  const flow = useOpsFlow(accountId);
  const propose = usePropose(accountId, state.accounts.filter((a) => a.network === state.network));
  const load = useAsync();
  const [info, setInfo] = useState<IssuerAssetView | null>(null);
  const [tab, setTab] = useState<'update' | 'issue' | 'burn' | 'fees' | 'feed' | 'issuer'>('update');
  const [err, setErr] = useState<string | null>(null);
  const [confirmHead, setConfirmHead] = useState('');
  const [confirmDetails, setConfirmDetails] = useState<React.ReactNode>(null);
  const { lang } = usePrefs();
  useEffect(() => { void load.run(async () => setInfo(await send<IssuerAssetView>({ type: 'getIssuerAsset', assetId, accountId }))); }, [assetId, accountId]);
  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={t('资产操作已提交', 'Asset operation submitted')} message={t('交易已提交。可在区块浏览器查看。', 'Submitted. View it in the explorer.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={onBack} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (flow.step === 'confirm' && flow.preview) {
    return <ConfirmOps title={t('确认资产操作', 'Confirm asset operation')} preview={flow.preview} operations={flow.ops} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={state.accounts.find((a) => a.id === accountId)?.name ?? ''} requiresOwner={flow.preview.requiresOwner} onBack={flow.backToForm} onSubmit={flow.runExecute} headline={confirmHead || undefined} details={confirmDetails} />;
  }
  const show = (head: string, details: React.ReactNode) => { setConfirmHead(head); setConfirmDetails(details); };
  const run = async (built: readonly [number, Record<string, unknown>], name: string) => {
    const packed = await propose.wrap([[name, built[1]]]);
    void flow.runPreview(packed.operations, packed.signer);
  };
  return (
    <div className="screen" data-testid="asset-manage">
      <PageHeader title={info ? info.symbol : t('管理资产', 'Manage asset')} onBack={onBack} />
      <div className="screen-body">
        <button type="button" className="small-btn" data-testid="asset-create-entry" onClick={onCreate}>{t('创建资产', 'Create asset')}</button>
        <ErrorBox error={load.error} />
        {load.busy && !info ? <p className="small muted">{t('正在读取资产…', 'Loading asset…')}</p> : null}
        {info && !info.youAreIssuer ? <div className="warn" data-testid="asset-not-issuer">{t('当前账户不是该资产的发行人。', 'This account is not the issuer of this asset.')}</div> : null}
        {info && info.youAreIssuer ? (
          <>
            <p className="small muted page-title-row">{info.symbol} · {t('手续费池', 'Fee pool')} {info.feePool} · {t('累计手续费', 'Accumulated fees')} {info.accumulatedFees}<HelpTip text={gloss(t, 'feePool')} /></p>
            <ChainIdNote id={info.id} />
            <div className="seg-pills scroll" data-testid="asset-tabs">
              {(['update', 'issue', 'burn', 'fees', 'feed', 'issuer'] as const).filter((k) => k !== 'feed' || info.isBitasset).map((k) => (
                <button type="button" key={k} className={tab === k ? 'pill on' : 'pill'} data-testid={`asset-tab-${k}`} onClick={() => setTab(k)}>{label(t, k)}</button>
              ))}
            </div>
            {tab === 'update' ? <UpdateForm info={info} lang={lang} onRun={async (op, lines) => { show(t(`修改 ${info.symbol} (${info.id})`, `Update ${info.symbol} (${info.id})`), <ul className="proposal-ops" data-testid="asset-update-diff">{lines.map((l) => <li key={l.zh}>{lang === 'en' ? l.en : l.zh}</li>)}</ul>); await run(op, 'asset_update'); }} /> : null}
            {tab === 'issue' ? <AmountTo info={info} lang={lang} test="issue" labelText={t('发行给', 'Issue to')} onRun={async (amt, to) => { const text = `${formatAmount(amt.toString(), info.precision)} ${info.symbol}`; show(t(`发行 ${text}`, `Issue ${text}`), <div>{info.symbol} · {info.id}</div>); await run(buildAssetIssue(accountId, info.id, amt, to, info.precision), 'asset_issue'); }} /> : null}
            {tab === 'burn' ? <AmountForm info={info} lang={lang} test="burn" warn={t('销毁不可恢复。确认时需要输入账户名。', 'Burning cannot be undone. Confirmation asks for the account name.')} onRun={async (amt) => { const text = `${formatAmount(amt.toString(), info.precision)} ${info.symbol}`; show(t(`销毁 ${text}`, `Burn ${text}`), <div data-testid="burn-asset">{info.symbol} · {info.id} · {text}</div>); await run(buildAssetReserve(accountId, info.id, amt), 'asset_reserve'); }} /> : null}
            {tab === 'fees' ? <FeeForms info={info} accountId={accountId} onRun={run} /> : null}
            {tab === 'feed' && info.isBitasset ? <FeedForms info={info} accountId={accountId} onRun={run} /> : null}
            {tab === 'issuer' ? <IssuerForm onRun={(id) => run(buildAssetUpdateIssuer(accountId, info.id, id), 'asset_update_issuer')} /> : null}
            {propose.bar}
            <p className="small muted page-title-row">{t('手续费与权限', 'Fee and authority')}<HelpTip text={t('确认页会显示这笔操作的手续费。转让发行人需要 owner 私钥。', 'The confirmation page shows this operation’s fee. Transferring the issuer requires the owner key.')} /></p>
          </>
        ) : null}
        <ErrorBox error={err || flow.previewRun.error} />
        {watchOnly ? <div className="warn">{t('观察账户不能签名。', 'A watch-only account cannot sign.')}</div> : null}
      </div>
    </div>
  );
}

function label(t: (zh: string, en: string) => string, k: string) {
  const map: Record<string, [string, string]> = {
    update: ['参数', 'Options'], issue: ['发行', 'Issue'], burn: ['销毁', 'Burn'],
    fees: ['手续费池', 'Fee pool'], feed: ['喂价', 'Feeds'], issuer: ['转让发行人', 'Transfer issuer'],
  };
  const pair = map[k] ?? [k, k];
  return t(pair[0], pair[1]);
}

/** The flag checkbox is the "enabled now" control. Hide it while the permission is off and the flag is off, so create-asset rows are not a repeated disabled "flag" box. */
export function showAssetFlagControl(perms: number, flags: number, bit: number): boolean {
  return (perms & bit) !== 0 || (flags & bit) !== 0;
}

function BitBoxes({ bits, perms, flags, onPerm, onFlag, locked }: { bits: { bit: number; zh: string; en: string }[]; perms: number; flags: number; onPerm: (bit: number, on: boolean) => void; onFlag: (bit: number, on: boolean) => void; locked: Set<number> }) {
  const t = useT();
  return (
    <div data-testid="asset-bits">
      <p className="small warn-text">{t('发行人权限一旦取消就不能再打开。下面未勾选且已锁定的权限不能重新开启。', 'Issuer permissions can only be removed, never turned back on. Locked permissions below cannot be enabled again.')}</p>
      {bits.map((b) => {
        const permOn = (perms & b.bit) !== 0;
        const flagOn = (flags & b.bit) !== 0;
        return (
          <div key={b.bit} className="perm-row" data-testid={`asset-bit-${b.bit}`}>
            <span className="perm-name page-title-row">{t(b.zh, b.en)}<HelpTip text={flagGloss(t, b.bit)} /></span>
            <label><input type="checkbox" data-testid={`perm-${b.bit}`} checked={permOn} disabled={locked.has(b.bit)} onChange={(e) => onPerm(b.bit, e.target.checked)} /> {t('允许以后修改', 'Can change later')}</label>
            {showAssetFlagControl(perms, flags, b.bit) ? (
              <label><input type="checkbox" data-testid={`flag-${b.bit}`} checked={flagOn} onChange={(e) => onFlag(b.bit, e.target.checked)} /> {t('当前开启', 'Enabled now')}</label>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function UpdateForm({ info, lang, onRun }: { info: IssuerAssetView; lang: 'zh' | 'en'; onRun: (op: readonly [number, Record<string, unknown>], lines: { zh: string; en: string }[]) => Promise<void> }) {
  const t = useT();
  const [desc, setDesc] = useState(info.description);
  const [supply, setSupply] = useState('');
  const [feePct, setFeePct] = useState(String(info.marketFeePercent));
  const [perms, setPerms] = useState(info.issuerPermissions);
  const [flags, setFlags] = useState(info.flags);
  const [err, setErr] = useState<string | null>(null);
  const locked = new Set(ASSET_FLAG_BITS.filter((b) => (info.issuerPermissions & b.bit) === 0).map((b) => b.bit));
  const submit = async () => {
    const prec = info.precision;
    const maxSupply = supply.trim() ? wholeToSat(supply, prec) : BigInt(info.maxSupply);
    const options: AssetOptionsInput = {
      maxSupply,
      marketFeePercent: Math.round(Number(feePct) * 100),
      maxMarketFee: BigInt(info.maxMarketFee || info.maxSupply),
      issuerPermissions: perms,
      flags,
      description: desc,
      coreExchangeRate: {
        base: { amount: info.coreExchangeBase || '1', asset_id: info.coreExchangeBaseAsset || info.id },
        quote: { amount: info.coreExchangeQuote || '1', asset_id: info.coreExchangeQuoteAsset || '1.3.0' },
      },
    };
    const lines = assetUpdateDiff({
      symbol: info.symbol, assetId: info.id, precision: prec,
      previousDescription: info.description, previousMaxSupply: BigInt(info.maxSupply),
      previousMarketFeeRaw: info.marketFeeRaw, previousFlags: info.flags, previousPermissions: info.issuerPermissions,
      next: options,
    });
    await onRun(buildAssetUpdate({ issuer: info.issuer, assetId: info.id, previousPermissions: info.issuerPermissions, previousFlags: info.flags, options, mpa: info.isBitasset }), lines);
  };
  const bits = info.isBitasset ? ASSET_FLAG_BITS : UIA_BITS;
  return (
    <div data-testid="asset-update-form">
      <label className="field"><span className="field-label">{t('描述', 'Description')}</span>
        <input data-testid="asset-update-desc" value={desc} onChange={(e) => setDesc(e.target.value)} /></label>
      <label className="field"><span className="field-label page-title-row">{t('新的最大供应量(留空保持不变)', 'New max supply (blank keeps current)')}<HelpTip text={gloss(t, 'maxSupply')} /></span>
        <input data-testid="asset-update-supply" value={supply} onChange={(e) => setSupply(e.target.value.trim())} inputMode="decimal" placeholder={info.maxSupply} /></label>
      <label className="field"><span className="field-label page-title-row">{t('市场手续费 %', 'Market fee %')}<HelpTip text={gloss(t, 'marketFee')} /></span>
        <input data-testid="asset-update-fee" value={feePct} onChange={(e) => setFeePct(e.target.value.trim())} inputMode="decimal" /></label>
      <BitBoxes bits={bits} perms={perms} flags={flags} locked={locked} onPerm={(bit, on) => { setPerms(on ? perms | bit : perms & ~bit); if (!on) setFlags((f) => f & ~bit); }} onFlag={(bit, on) => setFlags(on ? flags | bit : flags & ~bit)} />
      {info.isBitasset ? <p className="small muted page-title-row">{t('智能资产', 'Smartcoin')}<HelpTip text={gloss(t, 'smartcoin')} /></p> : null}
      <ErrorBox error={err} />
      <button type="button" className="primary" data-testid="asset-update-go" onClick={() => { setErr(null); void Promise.resolve().then(submit).catch((e) => setErr(assetErrorText(e, lang))); }}>{t('继续', 'Continue')}</button>
    </div>
  );
}

function AmountForm({ info, lang, test, warn, onRun }: { info: IssuerAssetView; lang: 'zh' | 'en'; test: string; warn?: string; onRun: (amt: bigint) => Promise<void> }) {
  const t = useT();
  const [amt, setAmt] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <div>
      {warn ? <p className="small warn-text page-title-row">{warn}<HelpTip text={gloss(t, 'burn')} /></p> : null}
      <label className="field"><span className="field-label">{t('数量', 'Amount')}</span>
        <input data-testid={`asset-${test}-amount`} value={amt} onChange={(e) => setAmt(e.target.value.trim())} inputMode="decimal" /></label>
      <ErrorBox error={err} />
      <button type="button" className="primary" data-testid={`asset-${test}-go`} onClick={() => { setErr(null); void Promise.resolve().then(() => onRun(wholeToSat(amt, info.precision))).catch((e) => setErr(assetErrorText(e, lang))); }}>{t('继续', 'Continue')}</button>
    </div>
  );
}

function AmountTo({ info, lang, test, labelText, onRun }: { info: IssuerAssetView; lang: 'zh' | 'en'; test: string; labelText: string; onRun: (amt: bigint, to: string) => Promise<void> }) {
  const t = useT();
  const [amt, setAmt] = useState('');
  const [to, setTo] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    const hit = await send<{ id: string } | null>({ type: 'resolveAccount', name: to.trim().toLowerCase() });
    if (!hit) throw new Error(t('找不到账户', 'Account not found'));
    await onRun(wholeToSat(amt, info.precision), hit.id);
  };
  return (
    <div>
      <label className="field"><span className="field-label">{t('数量', 'Amount')}</span>
        <input data-testid={`asset-${test}-amount`} value={amt} onChange={(e) => setAmt(e.target.value.trim())} inputMode="decimal" /></label>
      <label className="field"><span className="field-label">{labelText}</span>
        <input data-testid={`asset-${test}-to`} value={to} onChange={(e) => setTo(e.target.value)} spellCheck={false} /></label>
      <ErrorBox error={err} />
      <button type="button" className="primary" data-testid={`asset-${test}-go`} onClick={() => { setErr(null); void Promise.resolve().then(go).catch((e) => setErr(assetErrorText(e, lang))); }}>{t('继续', 'Continue')}</button>
    </div>
  );
}

function FeeForms({ info, accountId, onRun }: { info: IssuerAssetView; accountId: string; onRun: (op: readonly [number, Record<string, unknown>], name: string) => Promise<void> }) {
  const t = useT();
  const [fund, setFund] = useState('');
  const [claim, setClaim] = useState('');
  const [pool, setPool] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const { lang } = usePrefs();
  const go = (which: 'fund' | 'fees' | 'pool') => {
    setErr(null);
    void Promise.resolve().then(() => {
      if (which === 'fund') return onRun(buildAssetFundFeePool(accountId, info.id, wholeToSat(fund, 5)), 'asset_fund_fee_pool');
      if (which === 'fees') return onRun(buildAssetClaimFees(accountId, info.id, wholeToSat(claim, info.precision)), 'asset_claim_fees');
      return onRun(buildAssetClaimPool(accountId, info.id, wholeToSat(pool, 5)), 'asset_claim_pool');
    }).catch((e) => setErr(assetErrorText(e, lang)));
  };
  return (
    <div data-testid="asset-fee-forms">
      <p className="small muted page-title-row">{t('手续费池', 'Fee pool')} {info.feePool} BTS · {t('可提取的市场手续费', 'Claimable market fees')} {info.accumulatedFees}<HelpTip text={gloss(t, 'feePool')} /></p>
      <label className="field"><span className="field-label">{t('注入核心资产 (BTS)', 'Add core asset (BTS)')}</span>
        <input data-testid="asset-fund-amount" value={fund} onChange={(e) => setFund(e.target.value.trim())} inputMode="decimal" /></label>
      <button type="button" data-testid="asset-fund-go" onClick={() => go('fund')}>{t('注资', 'Fund pool')}</button>
      <label className="field"><span className="field-label">{t('提取市场手续费', 'Claim market fees')}</span>
        <input data-testid="asset-claim-fees-amount" value={claim} onChange={(e) => setClaim(e.target.value.trim())} inputMode="decimal" /></label>
      <button type="button" data-testid="asset-claim-fees-go" onClick={() => go('fees')}>{t('提取手续费', 'Claim fees')}</button>
      <label className="field"><span className="field-label">{t('从手续费池提取 BTS', 'Claim BTS from the fee pool')}</span>
        <input data-testid="asset-claim-pool-amount" value={pool} onChange={(e) => setPool(e.target.value.trim())} inputMode="decimal" /></label>
      <button type="button" data-testid="asset-claim-pool-go" onClick={() => go('pool')}>{t('提取手续费池', 'Claim pool')}</button>
      <ErrorBox error={err} />
    </div>
  );
}

function FeedForms({ info, accountId, onRun }: { info: IssuerAssetView; accountId: string; onRun: (op: readonly [number, Record<string, unknown>], name: string) => Promise<void> }) {
  const t = useT();
  const { lang } = usePrefs();
  const [price, setPrice] = useState(info.currentFeedInput ?? '');
  const [mcr, setMcr] = useState(String((info.maintenanceCollateralRatio ?? 1750) / 10));
  const [mssr, setMssr] = useState(String((info.maximumShortSqueezeRatio ?? 1500) / 10));
  const [producers, setProducers] = useState(info.feedProducers.join(', '));
  const [err, setErr] = useState<string | null>(null);
  const names = info.feedProducers.map((id) => info.feedProducerNames[id] || id).join(', ');
  const publish = async () => {
    const quote = wholeToSat(price, 5);
    const base = 10n ** BigInt(info.precision);
    const px = { base: { amount: base.toString(), asset_id: info.id }, quote: { amount: quote.toString(), asset_id: info.backingAsset || '1.3.0' } };
    await onRun(buildAssetPublishFeed({
      publisher: accountId, assetId: info.id, settlement: px, coreExchange: px,
      maintenanceCollateralRatio: Math.round(Number(mcr) * 10),
      maximumShortSqueezeRatio: Math.round(Number(mssr) * 10),
    }), 'asset_publish_feed');
  };
  const saveProducers = async () => {
    const ids: string[] = [];
    for (const part of producers.split(/[\s,]+/).filter(Boolean)) {
      if (/^1\.2\.\d+$/.test(part)) ids.push(part);
      else {
        const hit = await send<{ id: string } | null>({ type: 'resolveAccount', name: part.toLowerCase() });
        if (!hit) throw new Error(t(`找不到账户 ${part}`, `Account ${part} not found`));
        ids.push(hit.id);
      }
    }
    await onRun(buildAssetUpdateFeedProducers(accountId, info.id, ids), 'asset_update_feed_producers');
  };
  const bit = async () => {
    await onRun(buildAssetUpdateBitasset(accountId, info.id, {
      feedLifetimeSec: info.feedLifetimeSec ?? 86400,
      minimumFeeds: info.minimumFeeds ?? 1,
      forceSettlementDelaySec: info.forceSettlementDelaySec ?? 86400,
      forceSettlementOffsetPercent: info.forceSettlementOffsetPercent ?? 0,
      maximumForceSettlementVolume: info.maximumForceSettlementVolume ?? 2000,
      shortBackingAsset: info.backingAsset || '1.3.0',
      maintenanceCollateralRatio: Math.round(Number(mcr) * 10),
      maximumShortSqueezeRatio: Math.round(Number(mssr) * 10),
    }), 'asset_update_bitasset');
  };
  return (
    <div data-testid="asset-feed-form">
      <p className="small muted page-title-row">{t('当前喂价人', 'Feed producers')}: {names || t('无', 'none')}<HelpTip text={gloss(t, 'feedProducers')} /></p>
      {info.youCanPublishFeed ? (
        <>
          <label className="field"><span className="field-label page-title-row">{t('喂价: 1 资产等于多少背书资产', 'Feed: backing units per 1 asset')}<HelpTip text={gloss(t, 'feed')} /></span>
            <input data-testid="asset-feed-price" value={price} onChange={(e) => setPrice(e.target.value.trim())} inputMode="decimal" /></label>
          <div className="field-row">
            <label className="field grow"><span className="field-label page-title-row">MCR %<HelpTip text={gloss(t, 'mcr')} /></span>
              <input data-testid="asset-feed-mcr" value={mcr} onChange={(e) => setMcr(e.target.value.trim())} inputMode="decimal" /></label>
            <label className="field grow"><span className="field-label page-title-row">MSSR %<HelpTip text={gloss(t, 'mssr')} /></span>
              <input data-testid="asset-feed-mssr" value={mssr} onChange={(e) => setMssr(e.target.value.trim())} inputMode="decimal" /></label>
          </div>
          <button type="button" data-testid="asset-feed-go" disabled={!price.trim()} onClick={() => { setErr(null); void Promise.resolve().then(publish).catch((e) => setErr(assetErrorText(e, lang))); }}>{t('发布喂价', 'Publish feed')}</button>
        </>
      ) : <p className="small muted">{t('当前账户不在喂价人列表中,不能发布喂价。', 'This account is not a feed producer, so it cannot publish a feed.')}</p>}
      <label className="field"><span className="field-label page-title-row">{t('喂价人(账户名或 ID,逗号分隔)', 'Feed producers (names or ids, comma-separated)')}<HelpTip text={gloss(t, 'feedProducers')} /></span>
        <input data-testid="asset-producers" value={producers} onChange={(e) => setProducers(e.target.value)} spellCheck={false} /></label>
      <button type="button" data-testid="asset-producers-go" onClick={() => { setErr(null); void Promise.resolve().then(saveProducers).catch((e) => setErr(assetErrorText(e, lang))); }}>{t('更新喂价人', 'Update feed producers')}</button>
      <p className="small muted page-title-row">{t('更新智能资产参数', 'Update bitasset options')}<HelpTip text={`${gloss(t, 'feedLifetime')} ${gloss(t, 'forceSettleDelay')}`} /></p>
      <button type="button" data-testid="asset-bitasset-go" onClick={() => { setErr(null); void Promise.resolve().then(bit).catch((e) => setErr(assetErrorText(e, lang))); }}>{t('更新智能资产参数', 'Update bitasset options')}</button>
      <ErrorBox error={err} />
    </div>
  );
}

function IssuerForm({ onRun }: { onRun: (id: string) => Promise<void> }) {
  const t = useT();
  const { lang } = usePrefs();
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    const hit = await send<{ id: string } | null>({ type: 'resolveAccount', name: name.trim().toLowerCase() });
    if (!hit) throw new Error(t('找不到账户', 'Account not found'));
    await onRun(hit.id);
  };
  return (
    <div data-testid="asset-issuer-form">
      <p className="small warn-text">{t('转让发行人需要当前账户的 owner 私钥,且不可撤销。确认时要输入账户名并重新验证钱包密码。', 'Transferring the issuer needs this account’s owner key and cannot be undone. Confirmation asks for the account name and the wallet password again.')}</p>
      <label className="field"><span className="field-label">{t('新发行人', 'New issuer')}</span>
        <input data-testid="asset-new-issuer" value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} /></label>
      <ErrorBox error={err} />
      <button type="button" className="primary" data-testid="asset-issuer-go" onClick={() => { setErr(null); void Promise.resolve().then(go).catch((e) => setErr(assetErrorText(e, lang))); }}>{t('继续', 'Continue')}</button>
    </div>
  );
}
