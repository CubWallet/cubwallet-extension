import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { buildFlashLoanPair, feeRatePercent, fundFeeAmount } from '../../../../src/lib/defi-ops';
import { accountsById, listSametFunds, lookupAsset, type AssetRef } from '../lib/data';
import { millionthsToPercent, percentToMillionths } from '../lib/feed';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { parseSignedAmount } from '../lib/signed-amount';
import { FEE } from '../lib/wallet';
import { AmountField, AssetIcon, AssetPickerField, CapsuleTabs, SubmitHint, TextField, confirmAction } from '../components/ui';

type Kind = 'borrow' | 'create' | 'update' | 'delete';

export function FlashPage() {
  const t = useT();
  const s = useSession();
  const [kind, setKind] = useState<Kind>('borrow');
  const [funds, setFunds] = useState<Awaited<ReturnType<typeof listSametFunds>>>([]);
  const [ownerNames, setOwnerNames] = useState<Record<string, string>>({});
  const [fundId, setFundId] = useState('');
  const [query, setQuery] = useState('');
  const [amount, setAmount] = useState('');
  const [feeRate, setFeeRate] = useState('1');
  const [asset, setAsset] = useState<AssetRef | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const fund = funds.find((f) => f.id === fundId) ?? null;
  const ownerOnly = kind === 'update' || kind === 'delete';

  useEffect(() => {
    setLoading(true);
    void listSametFunds().then(async (rows) => {
      setFunds(rows);
      const names = await accountsById(rows.map((f) => f.owner)).catch(() => ({}));
      const map: Record<string, string> = {};
      for (const [id, a] of Object.entries(names)) map[id] = a.name;
      setOwnerNames(map);
    }, () => setFunds([])).finally(() => setLoading(false));
  }, [s.network, s.refreshKey]);
  useEffect(() => {
    void lookupAsset('BTS').then((a) => { if (a) setAsset({ id: a.id, symbol: a.symbol, precision: a.precision }); }).catch(() => {});
  }, [s.network]);
  useEffect(() => {
    if (kind === 'update' && fund) setFeeRate(millionthsToPercent(fund.feeRate));
  }, [kind, fund?.id, fund?.feeRate]);

  const shown = useMemo(() => {
    const scoped = ownerOnly && s.viewed ? funds.filter((f) => f.owner === s.viewed!.id) : funds;
    const q = query.trim().toUpperCase();
    if (!q) return scoped;
    return scoped.filter((f) => `${f.symbol ?? ''} ${f.id} ${f.assetId} ${f.owner} ${ownerNames[f.owner] ?? ''}`.toUpperCase().includes(q));
  }, [funds, query, ownerOnly, s.viewed, ownerNames]);

  const isOwner = !!(s.viewed && fund && fund.owner === s.viewed.id);

  const submit = async () => {
    if (!s.viewed) return;
    setBusy(true); setErr(null);
    try {
      if (kind === 'borrow') {
        if (!fund) throw new Error(t('请选择资金池', 'Choose a fund'));
        const raw = parseAmount(amount, fund.precision ?? 5);
        const pair = buildFlashLoanPair({ accountId: s.viewed.id, fundId: fund.id, assetId: fund.assetId, amount: raw, feeRate: fund.feeRate });
        await s.sign([['samet_fund_borrow', pair[0][1]], ['samet_fund_repay', pair[1][1]]]);
      } else if (kind === 'create') {
        if (!asset) throw new Error(t('请选择资产', 'Choose an asset'));
        const raw = parseAmount(amount, asset.precision);
        await s.sign([['samet_fund_create', { fee: FEE, owner_account: s.viewed.id, balance: raw.toString(), asset_type: asset.id, fee_rate: percentToMillionths(feeRate), extensions: [] }]]);
      } else if (kind === 'delete') {
        if (!fundId) throw new Error(t('请选择资金池', 'Choose a fund'));
        if (!isOwner) throw new Error(t('只有资金池所有者可以删除', 'Only the fund owner can delete it'));
        if (!confirmAction(t('确认删除这个资金池？余额会退回所有者。', 'Delete this fund? The balance returns to the owner.'))) return;
        await s.sign([['samet_fund_delete', { fee: FEE, owner_account: s.viewed.id, fund_id: fundId, extensions: [] }]]);
      } else {
        if (!fund) throw new Error(t('请选择资金池', 'Choose a fund'));
        if (!isOwner) throw new Error(t('只有资金池所有者可以修改', 'Only the fund owner can update it'));
        const body: Record<string, unknown> = { fee: FEE, owner_account: s.viewed.id, fund_id: fund.id, extensions: [] };
        if (amount.trim()) body.delta_amount = { amount: parseSignedAmount(amount, fund.precision ?? 5).toString(), asset_id: fund.assetId };
        if (feeRate.trim()) {
          const next = percentToMillionths(feeRate);
          if (next !== fund.feeRate) body.new_fee_rate = next;
        }
        if (!body.delta_amount && body.new_fee_rate == null) throw new Error(t('没有要修改的内容', 'Nothing to update'));
        await s.sign([['samet_fund_update', body]]);
      }
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  let feePreview: string | null = null;
  try {
    if (kind === 'borrow' && fund && amount) feePreview = formatAmount(fundFeeAmount(parseAmount(amount, fund.precision ?? 5), fund.feeRate).toString(), fund.precision ?? 5);
  } catch { feePreview = null; }

  const hint = !s.canSign ? s.signHint
    : kind !== 'create' && !fund ? t('请选择资金池。', 'Choose a fund.')
    : (kind === 'update' || kind === 'delete') && fund && !isOwner ? t('只能修改或删除当前账户自己的资金池。', 'You can only update or delete funds owned by this account.')
    : null;

  return (
    <div className="stack" data-testid="page-flash">
      <section className="card">
        <div className="page-head"><h2>{t('闪电贷', 'Flash loans')}</h2></div>
        <CapsuleTabs value={kind} onChange={setKind} items={[['borrow', t('借款并还款', 'Borrow and repay')], ['create', t('创建资金池', 'Create fund')], ['update', t('修改资金池', 'Update fund')], ['delete', t('删除资金池', 'Delete fund')]]} />
        {kind === 'borrow' ? <p className="muted">{t('借款和还款会放在同一笔交易里。', 'Borrow and repay are placed in the same transaction.')}</p> : null}
      </section>
      <section className="card">
        {kind !== 'create' ? (
          <>
            <TextField label={t('搜索资金池', 'Search funds')} value={query} onChange={setQuery} placeholder="BTS / 1.20.x" />
            <p className="small muted">{loading ? t('正在加载全部资金池…', 'Loading every fund…') : ownerOnly ? t(`当前账户的资金池 ${shown.length} 个`, `${shown.length} funds owned by this account`) : t(`共 ${funds.length} 个资金池`, `${funds.length} funds`)}</p>
            <div className="picker" data-testid="flash-fund">
              {shown.map((f) => (
                <button key={f.id} type="button" className={`pick-row ${fundId === f.id ? 'on' : ''}`} onClick={() => setFundId(f.id)}>
                  <AssetIcon symbol={f.symbol ?? 'BTS'} />
                  <div>
                    <div className="row-title">{f.symbol ?? f.assetId}</div>
                    <div className="row-sub">{f.id} · {t('所有者', 'Owner')} {ownerNames[f.owner] || f.owner} · {t('余额', 'Balance')} {formatAmount(f.balance, f.precision ?? 0)} {f.symbol ?? ''} · {t('费率', 'Fee')} {feeRatePercent(f.feeRate)}</div>
                  </div>
                </button>
              ))}
            </div>
          </>
        ) : (
          <AssetPickerField label={t('资产', 'Asset')} value={asset} onChange={setAsset} testid="flash-asset" />
        )}
        <div className="stack" style={{ marginTop: 14 }}>
          {kind !== 'delete' ? <AmountField label={kind === 'update' ? t('数量变化（正数增加，可用负号减少）', 'Delta (positive adds, minus withdraws)') : t('数量', 'Amount')} value={amount} onChange={setAmount} unit={kind === 'create' ? asset?.symbol : fund?.symbol} icon={kind === 'create' ? asset?.symbol : fund?.symbol} testid="flash-amount" /> : null}
          {kind === 'create' || kind === 'update' ? <AmountField label={t('费率（%）', 'Fee rate (%)')} value={feeRate} onChange={setFeeRate} testid="flash-fee" hint={kind === 'update' ? t('费率没变时不会提交费率字段。', 'An unchanged fee rate is not submitted.') : t('例如 0.01 表示 0.01%，1 表示 1%', 'For example 0.01 means 0.01%, and 1 means 1%')} /> : null}
          {feePreview ? <p className="small">{t('预计资金池费用', 'Estimated fund fee')} {feePreview} {fund?.symbol}</p> : null}
          {err ? <div className="banner bad">{err}</div> : null}
          <div className="actions"><button type="button" className="primary" data-testid="flash-submit" disabled={!s.canSign || busy || ((kind === 'update' || kind === 'delete') && (!fund || !isOwner))} onClick={() => void submit()}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
          <SubmitHint hint={hint} />
        </div>
      </section>
    </div>
  );
}
