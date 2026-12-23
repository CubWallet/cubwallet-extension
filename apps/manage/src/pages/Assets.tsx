import React, { useEffect, useState } from 'react';
import { parseAmount } from '../../../../src/lib/amount';
import {
  ALL_PERMISSION_MASK, NEW_ASSET_PLACEHOLDER, UIA_PERMISSION_MASK,
  buildAssetClaimPool, buildAssetCreate, buildAssetFundFeePool, buildAssetIssue, buildAssetPublishFeed,
  buildAssetReserve, buildAssetUpdate, buildAssetUpdateFeedProducers, buildAssetUpdateIssuer, wholeToSat,
  type AssetOptionsInput, type BitassetOptionsInput,
} from '../../../../src/lib/asset-ops';
import { ASSET_FLAG_BITS } from '../../../../src/lib/asset-info';
import { chain } from '../lib/chain';
import { loadAccountObject, lookupAccount, lookupAsset } from '../lib/data';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';

type Tab = 'create' | 'create-mpa' | 'update' | 'issue' | 'burn' | 'fees' | 'feed' | 'issuer';

export function AssetsPage() {
  const t = useT();
  const s = useSession();
  const initial: Tab = s.route.mode === 'create-mpa' ? 'create-mpa' : s.route.asset && s.route.asset !== 'create' ? 'update' : 'create';
  const [tab, setTab] = useState<Tab>(initial);
  const [symbol, setSymbol] = useState('');
  const [precision, setPrecision] = useState('4');
  const [supply, setSupply] = useState('1000000');
  const [desc, setDesc] = useState('');
  const [assetQ, setAssetQ] = useState(s.route.asset && s.route.asset !== 'create' ? s.route.asset : '');
  const [info, setInfo] = useState<Record<string, unknown> | null>(null);
  const [amount, setAmount] = useState('');
  const [to, setTo] = useState('');
  const [feedPx, setFeedPx] = useState('');
  const [producers, setProducers] = useState('');
  const [newIssuer, setNewIssuer] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (s.route.mode === 'create-mpa') setTab('create-mpa');
    else if (s.route.asset === 'create' || s.route.mode === 'create') setTab('create');
    else if (s.route.asset) { setAssetQ(s.route.asset); setTab('update'); }
  }, [s.route.asset, s.route.mode]);

  useEffect(() => {
    if (!assetQ || tab === 'create' || tab === 'create-mpa') { setInfo(null); return; }
    void lookupAsset(assetQ).then(async (a) => {
      if (!a) { setInfo(null); return; }
      const [full] = await chain.db<Array<Record<string, unknown> | null>>('get_assets', [a.id]);
      setInfo(full ?? a.raw);
    }).catch(() => setInfo(null));
  }, [assetQ, tab, s.refreshKey]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr(null);
    try { await fn(); } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const create = (mpa: boolean) => run(async () => {
    if (!s.viewed) return;
    const prec = Number(precision);
    const maxSupply = wholeToSat(supply, prec);
    const options: AssetOptionsInput = {
      maxSupply, marketFeePercent: 0, maxMarketFee: maxSupply,
      issuerPermissions: mpa ? 0x01 | 0x10 | 0x20 | 0x80 : 0x01, flags: 0, description: desc.trim(),
      coreExchangeRate: { base: { amount: (10n ** BigInt(prec)).toString(), asset_id: NEW_ASSET_PLACEHOLDER }, quote: { amount: '100000', asset_id: '1.3.0' } },
    };
    const bitasset: BitassetOptionsInput | null = mpa ? {
      feedLifetimeSec: 86400, minimumFeeds: 1, forceSettlementDelaySec: 86400,
      forceSettlementOffsetPercent: 0, maximumForceSettlementVolume: 2000, shortBackingAsset: '1.3.0',
      maintenanceCollateralRatio: 1750, maximumShortSqueezeRatio: 1500, initialCollateralRatio: 1750,
    } : null;
    const built = buildAssetCreate({ issuer: s.viewed.id, symbol, precision: prec, options, bitasset, predictionMarket: false });
    await s.sign([built]);
  });

  const needAsset = () => {
    if (!info?.id) throw new Error(t('请先填写要管理的资产', 'Enter the asset to manage'));
    return info;
  };

  return (
    <div className="panel" data-testid="page-assets">
      <h2>{t('资产发行', 'Asset issuance')}</h2>
      <div className="tabs">
        {([
          ['create', '创建资产', 'Create asset'], ['create-mpa', '创建智能资产', 'Create smart asset'],
          ['update', '参数', 'Parameters'], ['issue', '发行', 'Issue'], ['burn', '销毁', 'Burn'],
          ['fees', '手续费池', 'Fee pool'], ['feed', '喂价', 'Feed'], ['issuer', '转让发行人', 'Transfer issuer'],
        ] as const).map(([k, zh, en]) => (
          <button key={k} type="button" className={tab === k ? 'on' : ''} data-testid={`asset-tab-${k}`} onClick={() => setTab(k)}>{t(zh, en)}</button>
        ))}
      </div>
      {tab === 'create' || tab === 'create-mpa' ? (
        <>
          <label className="field"><span>{t('符号', 'Symbol')}</span><input data-testid="asset-symbol" value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} /></label>
          <label className="field"><span>{t('精度', 'Precision')}</span><input value={precision} onChange={(e) => setPrecision(e.target.value.trim())} /></label>
          <label className="field"><span>{t('最大供应量', 'Max supply')}</span><input value={supply} onChange={(e) => setSupply(e.target.value.trim())} /></label>
          <label className="field"><span>{t('描述', 'Description')}</span><input value={desc} onChange={(e) => setDesc(e.target.value)} /></label>
          <button type="button" className="primary" data-testid="asset-create-submit" disabled={!s.canSign || busy} onClick={() => void create(tab === 'create-mpa')}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button>
        </>
      ) : (
        <>
          <label className="field"><span>{t('资产符号或 ID', 'Asset symbol or id')}</span><input data-testid="asset-manage-id" value={assetQ} onChange={(e) => setAssetQ(e.target.value)} /></label>
          {info ? <p className="muted">{String(info.symbol)} · {String(info.id)} · {t('发行人', 'Issuer')} {String(info.issuer)}</p> : null}
          {tab === 'update' ? (
            <>
              <label className="field"><span>{t('描述', 'Description')}</span><input value={desc} onChange={(e) => setDesc(e.target.value)} /></label>
              <label className="field"><span>{t('新的最大供应量（留空保持不变）', 'New max supply (blank keeps current)')}</span><input value={supply} onChange={(e) => setSupply(e.target.value.trim())} /></label>
              <button type="button" className="primary" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                const a = needAsset();
                const opts = a.options as Record<string, unknown>;
                const prec = Number(a.precision);
                const options: AssetOptionsInput = {
                  maxSupply: supply.trim() ? wholeToSat(supply, prec) : BigInt(String(opts.max_supply ?? 0)),
                  marketFeePercent: Number(opts.market_fee_percent ?? 0),
                  maxMarketFee: BigInt(String(opts.max_market_fee ?? opts.max_supply ?? 0)),
                  issuerPermissions: Number(opts.issuer_permissions ?? UIA_PERMISSION_MASK),
                  flags: Number(opts.flags ?? 0),
                  description: desc || String(opts.description ?? ''),
                  coreExchangeRate: opts.core_exchange_rate as AssetOptionsInput['coreExchangeRate'],
                };
                await s.sign([buildAssetUpdate({ issuer: String(a.issuer), assetId: String(a.id), previousPermissions: Number(opts.issuer_permissions ?? 0), previousFlags: Number(opts.flags ?? 0), options, mpa: !!a.bitasset_data_id })]);
              })}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button>
            </>
          ) : null}
          {tab === 'issue' ? (
            <>
              <label className="field"><span>{t('发行数量', 'Issue amount')}</span><input value={amount} onChange={(e) => setAmount(e.target.value.trim())} /></label>
              <label className="field"><span>{t('接收账户', 'Recipient')}</span><input value={to} onChange={(e) => setTo(e.target.value)} /></label>
              <button type="button" className="primary" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                const a = needAsset();
                const recv = await lookupAccount(to);
                if (!recv) throw new Error(t('找不到接收账户', 'Recipient not found'));
                await s.sign([buildAssetIssue(String(a.issuer), String(a.id), parseAmount(amount, Number(a.precision)), recv.id, Number(a.precision))]);
              })}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button>
            </>
          ) : null}
          {tab === 'burn' ? (
            <>
              <p className="muted">{t('智能币不能用销毁取回，请到稳定币页清算。', 'Smartcoins cannot be burned this way. Use Settle on the stablecoin page.')}</p>
              <label className="field"><span>{t('销毁数量', 'Burn amount')}</span><input value={amount} onChange={(e) => setAmount(e.target.value.trim())} /></label>
              <button type="button" className="primary" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                const a = needAsset();
                if (a.bitasset_data_id) throw new Error(t('智能币不能销毁', 'Smartcoins cannot be burned'));
                await s.sign([buildAssetReserve(s.viewed!.id, String(a.id), parseAmount(amount, Number(a.precision)))]);
              })}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button>
            </>
          ) : null}
          {tab === 'fees' ? (
            <>
              <label className="field"><span>{t('向手续费池注入核心资产', 'Fund the fee pool with core asset')}</span><input value={amount} onChange={(e) => setAmount(e.target.value.trim())} /></label>
              <button type="button" className="primary" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                const a = needAsset();
                await s.sign([buildAssetFundFeePool(s.viewed!.id, String(a.id), parseAmount(amount, 5))]);
              })}>{t('注资手续费池', 'Fund fee pool')}</button>
              <button type="button" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                const a = needAsset();
                await s.sign([buildAssetClaimPool(String(a.issuer), String(a.id), parseAmount(amount, 5))]);
              })}>{t('提取手续费池', 'Claim fee pool')}</button>
            </>
          ) : null}
          {tab === 'feed' ? (
            <>
              <label className="field"><span>{t('喂价：1 资产等于多少背书资产', 'Feed: backing per 1 asset')}</span><input value={feedPx} onChange={(e) => setFeedPx(e.target.value.trim())} /></label>
              <button type="button" className="primary" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                const a = needAsset();
                if (!a.bitasset_data_id) throw new Error(t('只有智能资产需要喂价', 'Only smart assets need a feed'));
                const [ba] = await chain.db<Array<Record<string, unknown>>>('get_objects', [a.bitasset_data_id]);
                const backing = String((ba?.options as { short_backing_asset?: string } | undefined)?.short_backing_asset ?? '1.3.0');
                const px = { base: { amount: (10n ** BigInt(Number(a.precision))).toString(), asset_id: String(a.id) }, quote: { amount: wholeToSat(feedPx, 5).toString(), asset_id: backing } };
                await s.sign([buildAssetPublishFeed({ publisher: s.viewed!.id, assetId: String(a.id), settlement: px, coreExchange: px, maintenanceCollateralRatio: 1750, maximumShortSqueezeRatio: 1500 })]);
              })}>{t('发布喂价', 'Publish feed')}</button>
              <label className="field"><span>{t('喂价人账户，逗号分隔', 'Feed producers, comma-separated')}</span><input value={producers} onChange={(e) => setProducers(e.target.value)} /></label>
              <button type="button" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                const a = needAsset();
                const ids: string[] = [];
                for (const part of producers.split(/[\s,]+/).filter(Boolean)) {
                  const acc = await lookupAccount(part);
                  if (!acc) throw new Error(t(`找不到账户 ${part}`, `Account ${part} not found`));
                  ids.push(acc.id);
                }
                await s.sign([buildAssetUpdateFeedProducers(String(a.issuer), String(a.id), ids)]);
              })}>{t('更新喂价人', 'Update feed producers')}</button>
            </>
          ) : null}
          {tab === 'issuer' ? (
            <>
              <p className="warn">{t('转让发行人需要 owner 权限。扩展会要求再次输入钱包密码。', 'Transferring the issuer needs owner authority. The extension will ask for the wallet password again.')}</p>
              <label className="field"><span>{t('新发行人', 'New issuer')}</span><input value={newIssuer} onChange={(e) => setNewIssuer(e.target.value)} /></label>
              <button type="button" className="danger" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                const a = needAsset();
                const acc = await lookupAccount(newIssuer);
                if (!acc) throw new Error(t('找不到账户', 'Account not found'));
                await loadAccountObject(acc.id);
                await s.sign([buildAssetUpdateIssuer(String(a.issuer), String(a.id), acc.id)]);
              })}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button>
            </>
          ) : null}
        </>
      )}
      {err ? <div className="banner bad">{err}</div> : null}
      <p className="small muted">{t('权限位沿用链上当前值。创建时默认开启发行人市场手续费权限。', 'Permission bits keep the current on-chain values. Creation enables the issuer market-fee permission by default.')} {ASSET_FLAG_BITS.length + ALL_PERMISSION_MASK > 0 ? '' : ''}</p>
    </div>
  );
}
