import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { buildFlashLoanPair, feeRatePercent, fundFeeAmount } from '../../../../src/lib/defi-ops';
import { listSametFunds, lookupAsset, type AssetRef } from '../lib/data';
import { millionthsToPercent, percentToMillionths } from '../lib/feed';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';
import { AmountField, AssetIcon, AssetPickerField, CapsuleTabs, TextField } from '../components/ui';

type Kind = 'borrow' | 'create' | 'update' | 'delete';

export function FlashPage() {
  const t = useT();
  const s = useSession();
  const [kind, setKind] = useState<Kind>('borrow');
  const [funds, setFunds] = useState<Awaited<ReturnType<typeof listSametFunds>>>([]);
  const [fundId, setFundId] = useState('');
  const [query, setQuery] = useState('');
  const [amount, setAmount] = useState('');
  const [feeRate, setFeeRate] = useState('1');
  const [asset, setAsset] = useState<AssetRef | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const fund = funds.find((f) => f.id === fundId) ?? null;

  useEffect(() => {
    setLoading(true);
    void listSametFunds().then(setFunds, () => setFunds([])).finally(() => setLoading(false));
  }, [s.network, s.refreshKey]);
  useEffect(() => {
    void lookupAsset('BTS').then((a) => { if (a) setAsset({ id: a.id, symbol: a.symbol, precision: a.precision }); }).catch(() => {});
  }, [s.network]);
  useEffect(() => {
    if (kind === 'update' && fund) setFeeRate(millionthsToPercent(fund.feeRate));
  }, [kind, fund?.id, fund?.feeRate]);

  const shown = useMemo(() => {
    const q = query.trim().toUpperCase();
    if (!q) return funds;
    return funds.filter((f) => `${f.symbol ?? ''} ${f.id} ${f.assetId}`.toUpperCase().includes(q));
  }, [funds, query]);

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
        await s.sign([['samet_fund_delete', { fee: FEE, owner_account: s.viewed.id, fund_id: fundId, extensions: [] }]]);
      } else {
        if (!fund) throw new Error(t('请选择资金池', 'Choose a fund'));
        await s.sign([['samet_fund_update', {
          fee: FEE, owner_account: s.viewed.id, fund_id: fund.id,
          delta_amount: amount.trim() ? { amount: parseAmount(amount, fund.precision ?? 5).toString(), asset_id: fund.assetId } : undefined,
          new_fee_rate: feeRate.trim() ? percentToMillionths(feeRate) : undefined,
          extensions: [],
        }]]);
      }
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  let feePreview: string | null = null;
  try {
    if (kind === 'borrow' && fund && amount) feePreview = formatAmount(fundFeeAmount(parseAmount(amount, fund.precision ?? 5), fund.feeRate).toString(), fund.precision ?? 5);
  } catch { feePreview = null; }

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
            <p className="small muted">{loading ? t('正在加载全部资金池…', 'Loading every fund…') : t(`共 ${funds.length} 个资金池`, `${funds.length} funds`)}</p>
            <div className="picker" data-testid="flash-fund">
              {shown.map((f) => (
                <button key={f.id} type="button" className={`pick-row ${fundId === f.id ? 'on' : ''}`} onClick={() => setFundId(f.id)}>
                  <AssetIcon symbol={f.symbol ?? 'BTS'} />
                  <div>
                    <div className="row-title">{f.symbol ?? f.assetId}</div>
                    <div className="row-sub">{f.id} · {t('余额', 'Balance')} {formatAmount(f.balance, f.precision ?? 0)} {f.symbol ?? ''} · {t('费率', 'Fee')} {feeRatePercent(f.feeRate)}</div>
                  </div>
                </button>
              ))}
            </div>
          </>
        ) : (
          <AssetPickerField label={t('资产', 'Asset')} value={asset} onChange={setAsset} testid="flash-asset" />
        )}
        <div className="stack" style={{ marginTop: 14 }}>
          {kind !== 'delete' ? <AmountField label={kind === 'update' ? t('数量变化（可选）', 'Delta amount (optional)') : t('数量', 'Amount')} value={amount} onChange={setAmount} unit={kind === 'create' ? asset?.symbol : fund?.symbol} icon={kind === 'create' ? asset?.symbol : fund?.symbol} testid="flash-amount" /> : null}
          {kind === 'create' || kind === 'update' ? <AmountField label={t('费率（%）', 'Fee rate (%)')} value={feeRate} onChange={setFeeRate} testid="flash-fee" hint={t('例如 0.01 表示 0.01%，1 表示 1%', 'For example 0.01 means 0.01%, and 1 means 1%')} /> : null}
          {feePreview ? <p className="small">{t('预计资金池费用', 'Estimated fund fee')} {feePreview} {fund?.symbol}</p> : null}
          {err ? <div className="banner bad">{err}</div> : null}
          <div className="actions"><button type="button" className="primary" data-testid="flash-submit" disabled={!s.canSign || busy} onClick={() => void submit()}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
        </div>
      </section>
    </div>
  );
}
