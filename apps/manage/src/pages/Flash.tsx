import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { buildFlashLoanPair, feeRatePercent, fundFeeAmount } from '../../../../src/lib/defi-ops';
import { accountsById, listSametFunds, lookupAsset, type AssetRef } from '../lib/data';
import { millionthsToPercent, percentToMillionths } from '../lib/feed';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { parseSignedAmount } from '../lib/signed-amount';
import { FEE } from '../lib/wallet';
import { AmountField, AssetIcon, AssetPickerField, CapsuleTabs, EmptyState, HelpTip, SubmitHint, TextField, confirmAction, useSubmitText } from '../components/ui';
import { gloss } from '../../../../src/lib/glossary';
import { ProposeToggle } from '../components/propose';

type Kind = 'mine' | 'create' | 'test';
type Fund = Awaited<ReturnType<typeof listSametFunds>>[number];

export function FlashPage() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const initial: Kind = s.route.mode === 'create' ? 'create' : s.route.mode === 'test' || s.route.mode === 'borrow' ? 'test' : 'mine';
  const [kind, setKind] = useState<Kind>(initial);
  const [funds, setFunds] = useState<Fund[]>([]);
  const [ownerNames, setOwnerNames] = useState<Record<string, string>>({});
  const [fundId, setFundId] = useState('');
  const [editId, setEditId] = useState('');
  const [query, setQuery] = useState('');
  const [amount, setAmount] = useState('');
  const [feeRate, setFeeRate] = useState('1');
  const [asset, setAsset] = useState<AssetRef | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const fund = funds.find((f) => f.id === fundId) ?? null;

  useEffect(() => {
    if (s.route.mode === 'create') setKind('create');
    else if (s.route.mode === 'test' || s.route.mode === 'borrow') setKind('test');
    else if (s.route.mode === 'mine' || s.route.mode === 'update' || s.route.mode === 'delete') setKind('mine');
  }, [s.route.mode]);

  useEffect(() => {
    if (!funds.length) setLoading(true);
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

  const mine = useMemo(() => (s.viewed ? funds.filter((f) => f.owner === s.viewed!.id) : []), [funds, s.viewed]);
  useEffect(() => {
    if (kind !== 'mine') return;
    if (fund && s.viewed && fund.owner !== s.viewed.id) { setFundId(''); setEditId(''); }
  }, [kind, mine, fund, s.viewed]);

  const shownTest = useMemo(() => {
    const q = query.trim().toUpperCase();
    if (!q) return funds;
    return funds.filter((f) => `${f.symbol ?? ''} ${f.id} ${f.assetId} ${f.owner} ${ownerNames[f.owner] ?? ''}`.toUpperCase().includes(q));
  }, [funds, query, ownerNames]);

  const switchKind = (next: Kind) => {
    setKind(next);
    setErr(null);
    setAmount('');
    if (next === 'mine') {
      const selected = funds.find((f) => f.id === fundId);
      if (!selected || !s.viewed || selected.owner !== s.viewed.id) { setFundId(''); setEditId(''); }
    }
    if (next === 'create') { setFundId(''); setEditId(''); setFeeRate('1'); }
    if (next === 'test') setEditId('');
  };

  const signUpdate = async (row: Fund) => {
    if (!s.viewed) return;
    setBusy(true); setErr(null);
    try {
      if (row.owner !== s.viewed.id) throw new Error(t('只有资金池所有者可以修改', 'Only the fund owner can update it'));
      const body: Record<string, unknown> = { fee: FEE, owner_account: s.viewed.id, fund_id: row.id, extensions: [] };
      if (amount.trim()) body.delta_amount = { amount: parseSignedAmount(amount, row.precision ?? 5).toString(), asset_id: row.assetId };
      if (feeRate.trim()) {
        const next = percentToMillionths(feeRate);
        if (next !== row.feeRate) body.new_fee_rate = next;
      }
      if (!body.delta_amount && body.new_fee_rate == null) throw new Error(t('没有要修改的内容', 'Nothing to update'));
      await s.sign([['samet_fund_update', body]]);
      setAmount('');
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const signDelete = async (row: Fund) => {
    if (!s.viewed) return;
    if (row.owner !== s.viewed.id) { setErr(t('只有资金池所有者可以删除', 'Only the fund owner can delete it')); return; }
    if (!(await confirmAction(t('确认删除这个资金池？余额会退回所有者。', 'Delete this fund? The balance returns to the owner.'), { danger: true }))) return;
    setBusy(true); setErr(null);
    try { await s.sign([['samet_fund_delete', { fee: FEE, owner_account: s.viewed.id, fund_id: row.id, extensions: [] }]]); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const signCreate = async () => {
    if (!s.viewed) return;
    setBusy(true); setErr(null);
    try {
      if (!asset) throw new Error(t('请选择资产', 'Choose an asset'));
      const raw = parseAmount(amount, asset.precision);
      await s.sign([['samet_fund_create', { fee: FEE, owner_account: s.viewed.id, balance: raw.toString(), asset_type: asset.id, fee_rate: percentToMillionths(feeRate), extensions: [] }]]);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const signBorrow = async () => {
    if (!s.viewed) return;
    setBusy(true); setErr(null);
    try {
      if (!fund) throw new Error(t('请选择资金池', 'Choose a fund'));
      const raw = parseAmount(amount, fund.precision ?? 5);
      const pair = buildFlashLoanPair({ accountId: s.viewed.id, fundId: fund.id, assetId: fund.assetId, amount: raw, feeRate: fund.feeRate });
      await s.sign([['samet_fund_borrow', pair[0][1]], ['samet_fund_repay', pair[1][1]]]);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  let feePreview: string | null = null;
  try {
    if (kind === 'test' && fund && amount) feePreview = formatAmount(fundFeeAmount(parseAmount(amount, fund.precision ?? 5), fund.feeRate).toString(), fund.precision ?? 5);
  } catch { feePreview = null; }

  return (
    <div className="stack" data-testid="page-flash">
      <section className="card">
        <div className="page-head"><h2 className="page-title-row">{t('闪电贷', 'Flash loans')}<HelpTip text={gloss(t, 'flashLoan')} /></h2></div>
        <CapsuleTabs value={kind} onChange={switchKind} items={[['mine', t('我的资金池', 'My funds')], ['create', t('创建', 'Create')], ['test', t('借款并还款（测试）', 'Borrow and repay (test)')]]} testid="flash-tabs" />
        {kind === 'test' ? <p className="muted" data-testid="flash-test-note">{t('测试 / 开发者用途：借款和还款会放在同一笔交易里，用来验证资金池是否可用。', 'Test / developer use: borrow and repay are placed in the same transaction to check that a fund works.')}</p> : null}
      </section>
      {kind === 'mine' ? (
        <section className="card stack" data-testid="flash-mine">
          <p className="small muted">{loading ? t('正在加载资金池…', 'Loading funds…') : t(`当前账户的资金池 ${mine.length} 个`, `${mine.length} funds owned by this account`)}</p>
          {mine.length === 0 && !loading ? (
            <EmptyState text={t('当前账户还没有闪电贷资金池。', 'This account has no flash-loan funds yet.')} action={t('去创建', 'Create one')} onAction={() => switchKind('create')} testid="flash-empty" />
          ) : mine.map((f) => (
            <div key={f.id} className="subcard" data-testid="flash-mine-row">
              <div className="hero-id">
                <AssetIcon symbol={f.symbol ?? 'BTS'} />
                <div>
                  <div className="row-title">{f.symbol ?? f.assetId}</div>
                  <div className="row-sub">{t('余额', 'Balance')} {formatAmount(f.balance, f.precision ?? 0)} {f.symbol ?? ''} · {t('费率', 'Fee')} {feeRatePercent(f.feeRate)}</div>
                </div>
              </div>
              <div className="row-actions">
                <button type="button" className="ghost" data-testid="flash-edit" onClick={() => { setEditId(editId === f.id ? '' : f.id); setFundId(f.id); setFeeRate(millionthsToPercent(f.feeRate)); setAmount(''); }}>{t('修改', 'Edit')}</button>
                <button type="button" className="danger" data-testid="flash-delete" disabled={!s.canSign || busy} onClick={() => void signDelete(f)}>{t('删除', 'Delete')}</button>
              </div>
              {editId === f.id ? (
                <div className="stack" data-testid="flash-edit-form">
                  <AmountField label={t('数量变化（正数增加，可用负号减少）', 'Delta (positive adds, minus withdraws)')} value={amount} onChange={setAmount} unit={f.symbol} icon={f.symbol} testid="flash-amount" />
                  <AmountField label={t('费率（%）', 'Fee rate (%)')} value={feeRate} onChange={setFeeRate} testid="flash-fee" hint={t('费率没变时不会提交费率字段。', 'An unchanged fee rate is not submitted.')} tip={gloss(t, 'flashFee')} />
                  <ProposeToggle />
                  <div className="actions"><button type="button" className="primary" data-testid="flash-submit" disabled={!s.canSign || busy} onClick={() => void signUpdate(f)}>{submitText}</button></div>
                </div>
              ) : null}
            </div>
          ))}
          {err ? <div className="banner bad">{err}</div> : null}
          <SubmitHint hint={!s.canSign ? s.signHint : null} />
        </section>
      ) : null}
      {kind === 'create' ? (
        <section className="card stack">
          <AssetPickerField label={t('资产', 'Asset')} value={asset} onChange={setAsset} testid="flash-asset" />
          <AmountField label={t('数量', 'Amount')} value={amount} onChange={setAmount} unit={asset?.symbol} icon={asset?.symbol} testid="flash-amount" />
          <AmountField label={t('费率（%）', 'Fee rate (%)')} value={feeRate} onChange={setFeeRate} testid="flash-fee" hint={t('例如 0.01 表示 0.01%，1 表示 1%', 'For example 0.01 means 0.01%, and 1 means 1%')} tip={gloss(t, 'flashFee')} />
          {err ? <div className="banner bad">{err}</div> : null}
          <ProposeToggle />
          <div className="actions"><button type="button" className="primary" data-testid="flash-submit" disabled={!s.canSign || busy} onClick={() => void signCreate()}>{submitText}</button></div>
          <SubmitHint hint={!s.canSign ? s.signHint : null} />
        </section>
      ) : null}
      {kind === 'test' ? (
        <section className="card stack">
          <TextField label={t('搜索资金池', 'Search funds')} value={query} onChange={setQuery} placeholder={t('输入资产名称或所有者', 'Type an asset name or owner')} />
          <p className="small muted">{loading ? t('正在加载全部资金池…', 'Loading every fund…') : t(`共 ${funds.length} 个资金池`, `${funds.length} funds`)}</p>
          <div className="picker" data-testid="flash-fund">
            {shownTest.map((f) => (
              <button key={f.id} type="button" className={`pick-row radio-card ${fundId === f.id ? 'on' : ''}`} data-testid="flash-fund-card" onClick={() => setFundId(f.id)}>
                <span className={`radio-dot ${fundId === f.id ? 'on' : ''}`} aria-hidden="true" />
                <AssetIcon symbol={f.symbol ?? 'BTS'} />
                <div>
                  <div className="row-title">{f.symbol ?? f.assetId}</div>
                  <div className="row-sub">{t('所有者', 'Owner')} {ownerNames[f.owner] || f.owner} · {t('余额', 'Balance')} {formatAmount(f.balance, f.precision ?? 0)} {f.symbol ?? ''} · {t('费率', 'Fee')} {feeRatePercent(f.feeRate)}</div>
                </div>
              </button>
            ))}
          </div>
          <AmountField label={t('数量', 'Amount')} value={amount} onChange={setAmount} unit={fund?.symbol} icon={fund?.symbol} testid="flash-amount" />
          {feePreview ? <p className="small" data-testid="flash-fee-preview">{t('预计资金池费用', 'Estimated fund fee')} {feePreview} {fund?.symbol}</p> : <p className="small muted" data-testid="flash-fee-preview">{t('选择资金池并填写数量后显示预计手续费。', 'Choose a fund and enter an amount to preview the fee.')}</p>}
          {err ? <div className="banner bad">{err}</div> : null}
          <ProposeToggle />
          <div className="actions"><button type="button" className="primary" data-testid="flash-submit" disabled={!s.canSign || busy || !fund} onClick={() => void signBorrow()}>{submitText}</button></div>
          <SubmitHint hint={!s.canSign ? s.signHint : !fund ? t('请选择资金池。', 'Choose a fund.') : null} />
        </section>
      ) : null}
    </div>
  );
}
