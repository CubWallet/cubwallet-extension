import React, { useEffect, useState } from 'react';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { buildFlashLoanPair, feeRatePercent, fundFeeAmount } from '../../../../src/lib/defi-ops';
import { listSametFunds, lookupAsset } from '../lib/data';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';

type Kind = 'borrow' | 'create' | 'update' | 'delete';

export function FlashPage() {
  const t = useT();
  const s = useSession();
  const [kind, setKind] = useState<Kind>('borrow');
  const [funds, setFunds] = useState<Awaited<ReturnType<typeof listSametFunds>>>([]);
  const [fundId, setFundId] = useState('');
  const [amount, setAmount] = useState('');
  const [feeRate, setFeeRate] = useState('10000');
  const [assetQ, setAssetQ] = useState('BTS');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fund = funds.find((f) => f.id === fundId) ?? null;

  useEffect(() => { void listSametFunds().then(setFunds).catch(() => setFunds([])); }, [s.network, s.refreshKey]);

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
        const asset = await lookupAsset(assetQ);
        if (!asset) throw new Error(t('找不到资产', 'Asset not found'));
        const raw = parseAmount(amount, asset.precision);
        await s.sign([['samet_fund_create', { fee: FEE, owner_account: s.viewed.id, balance: raw.toString(), asset_type: asset.id, fee_rate: Number(feeRate), extensions: [] }]]);
      } else if (kind === 'delete') {
        if (!fundId) throw new Error(t('请选择资金池', 'Choose a fund'));
        await s.sign([['samet_fund_delete', { fee: FEE, owner_account: s.viewed.id, fund_id: fundId, extensions: [] }]]);
      } else {
        if (!fund) throw new Error(t('请选择资金池', 'Choose a fund'));
        await s.sign([['samet_fund_update', {
          fee: FEE, owner_account: s.viewed.id, fund_id: fund.id,
          delta_amount: amount.trim() ? { amount: parseAmount(amount, fund.precision ?? 5).toString(), asset_id: fund.assetId } : undefined,
          new_fee_rate: feeRate.trim() ? Number(feeRate) : undefined,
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
    <div className="panel" data-testid="page-flash">
      <h2>{t('闪电贷', 'Flash loans')}</h2>
      <div className="tabs">
        {([['borrow', '借款并还款', 'Borrow and repay'], ['create', '创建资金池', 'Create fund'], ['update', '修改资金池', 'Update fund'], ['delete', '删除资金池', 'Delete fund']] as const).map(([k, zh, en]) => (
          <button key={k} type="button" className={kind === k ? 'on' : ''} data-testid={`flash-${k}`} onClick={() => setKind(k)}>{t(zh, en)}</button>
        ))}
      </div>
      {kind === 'borrow' ? <p className="muted">{t('借款和还款会放在同一笔交易里。', 'Borrow and repay are placed in the same transaction.')}</p> : null}
      {kind !== 'create' ? (
        <label className="field"><span>{t('资金池', 'Fund')}</span>
          <select data-testid="flash-fund" value={fundId} onChange={(e) => setFundId(e.target.value)}>
            <option value="">{t('选择资金池', 'Choose a fund')}</option>
            {funds.map((f) => <option key={f.id} value={f.id}>{f.id} · {f.symbol ?? f.assetId} · {formatAmount(f.balance, f.precision ?? 0)} · {feeRatePercent(f.feeRate)}</option>)}
          </select>
        </label>
      ) : (
        <label className="field"><span>{t('资产符号或 ID', 'Asset symbol or id')}</span><input data-testid="flash-asset" value={assetQ} onChange={(e) => setAssetQ(e.target.value)} /></label>
      )}
      {kind !== 'delete' ? <label className="field"><span>{kind === 'update' ? t('数量变化（可选）', 'Delta amount (optional)') : t('数量', 'Amount')}</span><input data-testid="flash-amount" value={amount} onChange={(e) => setAmount(e.target.value.trim())} /></label> : null}
      {kind === 'create' || kind === 'update' ? <label className="field"><span>{t('费率（百万分比）', 'Fee rate (millionths)')}</span><input data-testid="flash-fee" value={feeRate} onChange={(e) => setFeeRate(e.target.value.trim())} /></label> : null}
      {feePreview ? <p className="small">{t('预计资金池费用', 'Estimated fund fee')} {feePreview} {fund?.symbol}</p> : null}
      {err ? <div className="banner bad">{err}</div> : null}
      <button type="button" className="primary" data-testid="flash-submit" disabled={!s.canSign || busy} onClick={() => void submit()}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button>
    </div>
  );
}
