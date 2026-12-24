import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount } from '../../../../src/lib/amount';
import { SubmitHint, useSubmitText } from '../components/ui';
import { lookupAccount, loadOverview, type AssetRef, type BalanceRow } from '../lib/data';
import { parseBatchCsv, parseBatchText, validateBatchRows, buildBatchTransfers, memoRowsHint, type BatchRowInput } from '../lib/batch-transfer';
import { estimateRequiredBtsFee } from '../lib/grid-chain';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';

export function BatchTransferPage() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [balances, setBalances] = useState<BalanceRow[]>([]);
  const [asset, setAsset] = useState<AssetRef | null>(null);
  const [rows, setRows] = useState<BatchRowInput[]>([{ account: '', amount: '', memo: '' }]);
  const [paste, setPaste] = useState('');
  const [resolved, setResolved] = useState<Record<string, { id: string; name: string } | null>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feeRaw, setFeeRaw] = useState('0');
  const [memoHint, setMemoHint] = useState<string | null>(null);

  useEffect(() => {
    if (!s.viewed) return;
    void loadOverview(s.viewed).then((d) => {
      setBalances(d.balances);
      setAsset((cur) => cur ?? d.balances[0] ?? null);
    }).catch((e) => setErr((e as Error).message));
  }, [s.viewed?.id, s.refreshKey]);

  useEffect(() => {
    const names = [...new Set(rows.map((r) => r.account.trim()).filter(Boolean))];
    let alive = true;
    void Promise.all(names.map(async (name) => {
      const hit = await lookupAccount(name).catch(() => null);
      return [name, hit] as const;
    })).then((pairs) => {
      if (!alive) return;
      const next: Record<string, { id: string; name: string } | null> = {};
      for (const [name, hit] of pairs) next[name] = hit;
      setResolved(next);
    });
    return () => { alive = false; };
  }, [rows]);

  const available = balances.find((b) => b.id === asset?.id);
  const btsAvailable = balances.find((b) => b.id === '1.3.0');
  const filled = rows.filter((r) => r.account || r.amount);
  const check = useMemo(() => validateBatchRows(
    filled,
    resolved,
    asset?.precision ?? 5,
    BigInt(available?.amount ?? '0'),
    { assetId: asset?.id, feeRaw: BigInt(feeRaw || '0'), btsAvailable: BigInt(btsAvailable?.amount ?? '0') },
  ), [filled, resolved, asset, available, feeRaw, btsAvailable]);

  useEffect(() => {
    if (!s.viewed || !asset || !check.rows.length || check.rows.some((r) => !r.accountId || !r.amountRaw)) {
      setFeeRaw('0');
      return;
    }
    const ops = check.rows.map((r) => ['transfer', {
      fee: FEE, from: s.viewed!.id, to: r.accountId, amount: { amount: r.amountRaw!.toString(), asset_id: asset.id }, extensions: [],
    }] as [string, Record<string, unknown>]);
    void estimateRequiredBtsFee(ops).then((fee) => setFeeRaw(fee ?? '0'));
  }, [s.viewed?.id, asset?.id, check.rows.map((r) => `${r.accountId}:${r.amountRaw}`).join('|')]);

  const applyRows = (next: BatchRowInput[]) => {
    setRows(next.length ? next : [{ account: '', amount: '' }]);
    setMemoHint(memoRowsHint(next));
  };

  const submit = async () => {
    if (!s.viewed || !asset) return;
    if (!s.canSign) { setErr(s.signHint); return; }
    if (check.problems.length) { setErr(check.problems[0]!); return; }
    setBusy(true); setErr(null);
    try {
      const ops = buildBatchTransfers({
        from: s.viewed.id,
        assetId: asset.id,
        rows: check.rows.map((r) => ({ accountId: r.accountId!, amountRaw: r.amountRaw! })),
      });
      await s.sign(ops);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div className="stack" data-testid="page-batch-transfer">
      <section className="card stack">
        <h2>{t('批量转账 / 空投', 'Batch transfer / airdrop')}</h2>
        <p className="muted">{t('选择一种持有资产，录入多个收款账户后打包成一笔交易。本页不会把备注加密上链。', 'Pick a held asset, enter recipients, and pack every transfer into one transaction. This page does not encrypt memos onto the chain.')}</p>
        <label className="amount-field">
          <span className="amount-label">{t('资产', 'Asset')}</span>
          <span className="amount-box">
            <select data-testid="batch-asset" value={asset?.id ?? ''} onChange={(e) => setAsset(balances.find((b) => b.id === e.target.value) ?? null)}>
              {balances.map((b) => <option key={b.id} value={b.id}>{b.symbol}</option>)}
            </select>
          </span>
        </label>
        {asset && available ? <p data-testid="batch-available">{t('可用余额', 'Available')} {formatAmount(available.amount, available.precision)} {asset.symbol}</p> : null}
        <div className="gov-table-wrap">
          <table className="gov-table" data-testid="batch-table">
            <thead><tr><th>{t('收款账户', 'Recipient')}</th><th>{t('数量', 'Amount')}</th><th>{t('说明', 'Note')}</th><th></th></tr></thead>
            <tbody>
              {rows.map((row, i) => {
                const view = check.rows.find((r) => r.index === i);
                return (
                  <tr key={i}>
                    <td><input data-testid={`batch-account-${i}`} value={row.account} onChange={(e) => setRows((cur) => cur.map((r, j) => j === i ? { ...r, account: e.target.value } : r))} /></td>
                    <td><input data-testid={`batch-amount-${i}`} value={row.amount} onChange={(e) => setRows((cur) => cur.map((r, j) => j === i ? { ...r, amount: e.target.value } : r))} /></td>
                    <td><input value={row.memo ?? ''} onChange={(e) => setRows((cur) => cur.map((r, j) => j === i ? { ...r, memo: e.target.value } : r))} /></td>
                    <td>
                      {view?.error ? <span className="bad small">{view.error}</span> : view?.accountId ? <span className="small muted">{view.accountId}</span> : null}
                      {view?.duplicate ? <span className="warn small"> {t('重复账户', 'Duplicate')}</span> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="actions">
          <button type="button" className="ghost" onClick={() => setRows((cur) => [...cur, { account: '', amount: '' }])}>{t('增加一行', 'Add row')}</button>
        </div>
        <label className="amount-field">
          <span className="amount-label">{t('粘贴多行（账户,数量）', 'Paste lines (account,amount)')}</span>
          <textarea className="batch-paste" data-testid="batch-paste" rows={5} value={paste} onChange={(e) => setPaste(e.target.value)} />
        </label>
        <div className="actions">
          <button type="button" className="ghost" data-testid="batch-import-text" onClick={() => { try { applyRows(parseBatchText(paste)); setErr(null); } catch (e) { setErr((e as Error).message); } }}>{t('导入文本', 'Import text')}</button>
          <label className="ghost" style={{ padding: '8px 12px' }}>
            {t('导入 CSV', 'Import CSV')}
            <input data-testid="batch-csv" type="file" accept=".csv,text/csv" hidden onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              void file.text().then((text) => { applyRows(parseBatchCsv(text)); setErr(null); }).catch((err) => setErr((err as Error).message));
            }} />
          </label>
        </div>
        {memoHint ? <div className="banner" data-testid="batch-memo-hint">{memoHint}</div> : null}
        <dl className="kv" data-testid="batch-summary">
          <dt>{t('总笔数', 'Count')}</dt><dd>{check.count}</dd>
          <dt>{t('总发送金额', 'Total')}</dt><dd>{asset ? `${formatAmount(check.total.toString(), asset.precision)} ${asset.symbol}` : '—'}</dd>
          <dt>{t('预估手续费', 'Estimated fee')}</dt><dd>{formatAmount(feeRaw || '0', 5)} BTS</dd>
        </dl>
        {check.problems.length ? <div className="banner">{check.problems.join(' · ')}</div> : null}
        {err ? <div className="banner bad">{err}</div> : null}
        <div className="actions">
          <button type="button" className="primary" data-testid="batch-go" disabled={!s.canSign || busy || !!check.problems.length} onClick={() => void submit()}>{submitText}</button>
        </div>
        <SubmitHint hint={!s.canSign ? s.signHint : null} />
      </section>
    </div>
  );
}
