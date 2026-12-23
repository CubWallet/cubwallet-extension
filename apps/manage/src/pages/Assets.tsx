import React, { useEffect, useState } from 'react';
import { parseAmount } from '../../../../src/lib/amount';
import {
  NEW_ASSET_PLACEHOLDER, UIA_PERMISSION_MASK,
  buildAssetClaimPool, buildAssetCreate, buildAssetFundFeePool, buildAssetIssue, buildAssetPublishFeed,
  buildAssetReserve, buildAssetUpdate, buildAssetUpdateFeedProducers, buildAssetUpdateIssuer, wholeToSat,
  type AssetOptionsInput, type BitassetOptionsInput,
} from '../../../../src/lib/asset-ops';
import { chain } from '../lib/chain';
import { loadAccountObject, lookupAccount, lookupAsset } from '../lib/data';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { AmountField, AssetIcon, CapsuleTabs, TextField } from '../components/ui';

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
    <div className="stack" data-testid="page-assets">
      <section className="card">
        <div className="page-head"><h2>{t('资产发行', 'Asset issuance')}</h2></div>
        <CapsuleTabs value={tab} onChange={setTab} items={[
          ['create', t('创建资产', 'Create asset')], ['create-mpa', t('创建智能资产', 'Create smart asset')],
          ['update', t('参数', 'Parameters')], ['issue', t('发行', 'Issue')], ['burn', t('销毁', 'Burn')],
          ['fees', t('手续费池', 'Fee pool')], ['feed', t('喂价', 'Feed')], ['issuer', t('转让发行人', 'Transfer issuer')],
        ]} />
      </section>
      <section className="card">
        {tab === 'create' || tab === 'create-mpa' ? (
          <div className="stack">
            <TextField label={t('符号', 'Symbol')} value={symbol} onChange={(v) => setSymbol(v.toUpperCase())} testid="asset-symbol" />
            <AmountField label={t('精度', 'Precision')} value={precision} onChange={setPrecision} />
            <AmountField label={t('最大供应量', 'Max supply')} value={supply} onChange={setSupply} />
            <TextField label={t('描述', 'Description')} value={desc} onChange={setDesc} />
            <div className="actions"><button type="button" className="primary" data-testid="asset-create-submit" disabled={!s.canSign || busy} onClick={() => void create(tab === 'create-mpa')}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
          </div>
        ) : (
          <div className="stack">
            <TextField label={t('资产符号或 ID', 'Asset symbol or id')} value={assetQ} onChange={setAssetQ} testid="asset-manage-id" />
            {info ? <div className="hero-id"><AssetIcon symbol={String(info.symbol)} /><div><div className="row-title">{String(info.symbol)}</div><div className="row-sub">{String(info.id)} · {t('发行人', 'Issuer')} {String(info.issuer)}</div></div></div> : null}
            {tab === 'update' ? (
              <>
                <TextField label={t('描述', 'Description')} value={desc} onChange={setDesc} />
                <AmountField label={t('新的最大供应量（留空保持不变）', 'New max supply (blank keeps current)')} value={supply} onChange={setSupply} />
                <div className="actions"><button type="button" className="primary" disabled={!s.canSign || busy} onClick={() => void run(async () => {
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
                })}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
              </>
            ) : null}
            {tab === 'issue' ? (
              <>
                <AmountField label={t('发行数量', 'Issue amount')} value={amount} onChange={setAmount} unit={info ? String(info.symbol) : undefined} icon={info ? String(info.symbol) : undefined} />
                <TextField label={t('接收账户', 'Recipient')} value={to} onChange={setTo} />
                <div className="actions"><button type="button" className="primary" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                  const a = needAsset();
                  const recv = await lookupAccount(to);
                  if (!recv) throw new Error(t('找不到接收账户', 'Recipient not found'));
                  await s.sign([buildAssetIssue(String(a.issuer), String(a.id), parseAmount(amount, Number(a.precision)), recv.id, Number(a.precision))]);
                })}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
              </>
            ) : null}
            {tab === 'burn' ? (
              <>
                <p className="muted">{t('智能币不能用销毁取回，请到稳定币页清算。', 'Smartcoins cannot be burned this way. Use Settle on the stablecoin page.')}</p>
                <AmountField label={t('销毁数量', 'Burn amount')} value={amount} onChange={setAmount} unit={info ? String(info.symbol) : undefined} icon={info ? String(info.symbol) : undefined} />
                <div className="actions"><button type="button" className="primary" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                  const a = needAsset();
                  if (a.bitasset_data_id) throw new Error(t('智能币不能销毁', 'Smartcoins cannot be burned'));
                  await s.sign([buildAssetReserve(s.viewed!.id, String(a.id), parseAmount(amount, Number(a.precision)))]);
                })}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
              </>
            ) : null}
            {tab === 'fees' ? (
              <>
                <AmountField label={t('向手续费池注入核心资产', 'Fund the fee pool with core asset')} value={amount} onChange={setAmount} unit="BTS" icon="BTS" />
                <div className="actions">
                  <button type="button" className="primary" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                    const a = needAsset();
                    await s.sign([buildAssetFundFeePool(s.viewed!.id, String(a.id), parseAmount(amount, 5))]);
                  })}>{t('注资手续费池', 'Fund fee pool')}</button>
                  <button type="button" className="ghost" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                    const a = needAsset();
                    await s.sign([buildAssetClaimPool(String(a.issuer), String(a.id), parseAmount(amount, 5))]);
                  })}>{t('提取手续费池', 'Claim fee pool')}</button>
                </div>
              </>
            ) : null}
            {tab === 'feed' ? (
              <>
                <AmountField label={t('喂价：1 资产等于多少背书资产', 'Feed: backing per 1 asset')} value={feedPx} onChange={setFeedPx} />
                <div className="actions"><button type="button" className="primary" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                  const a = needAsset();
                  if (!a.bitasset_data_id) throw new Error(t('只有智能资产需要喂价', 'Only smart assets need a feed'));
                  const [ba] = await chain.db<Array<Record<string, unknown>>>('get_objects', [a.bitasset_data_id]);
                  const backing = String((ba?.options as { short_backing_asset?: string } | undefined)?.short_backing_asset ?? '1.3.0');
                  const px = { base: { amount: (10n ** BigInt(Number(a.precision))).toString(), asset_id: String(a.id) }, quote: { amount: wholeToSat(feedPx, 5).toString(), asset_id: backing } };
                  await s.sign([buildAssetPublishFeed({ publisher: s.viewed!.id, assetId: String(a.id), settlement: px, coreExchange: px, maintenanceCollateralRatio: 1750, maximumShortSqueezeRatio: 1500 })]);
                })}>{t('发布喂价', 'Publish feed')}</button></div>
                <TextField label={t('喂价人账户，逗号分隔', 'Feed producers, comma-separated')} value={producers} onChange={setProducers} />
                <div className="actions"><button type="button" className="ghost" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                  const a = needAsset();
                  const ids: string[] = [];
                  for (const part of producers.split(/[\s,]+/).filter(Boolean)) {
                    const acc = await lookupAccount(part);
                    if (!acc) throw new Error(t(`找不到账户 ${part}`, `Account ${part} not found`));
                    ids.push(acc.id);
                  }
                  await s.sign([buildAssetUpdateFeedProducers(String(a.issuer), String(a.id), ids)]);
                })}>{t('更新喂价人', 'Update feed producers')}</button></div>
              </>
            ) : null}
            {tab === 'issuer' ? (
              <>
                <p className="warn">{t('转让发行人需要 owner 权限。扩展会要求再次输入钱包密码。', 'Transferring the issuer needs owner authority. The extension will ask for the wallet password again.')}</p>
                <TextField label={t('新发行人', 'New issuer')} value={newIssuer} onChange={setNewIssuer} />
                <div className="actions"><button type="button" className="danger" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                  const a = needAsset();
                  const acc = await lookupAccount(newIssuer);
                  if (!acc) throw new Error(t('找不到账户', 'Account not found'));
                  await loadAccountObject(acc.id);
                  await s.sign([buildAssetUpdateIssuer(String(a.issuer), String(a.id), acc.id)]);
                })}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
              </>
            ) : null}
          </div>
        )}
        {err ? <div className="banner bad">{err}</div> : null}
        <p className="small muted">{t('权限位沿用链上当前值。创建时默认开启发行人市场手续费权限。', 'Permission bits keep the current on-chain values. Creation enables the issuer market-fee permission by default.')}</p>
      </section>
    </div>
  );
}
