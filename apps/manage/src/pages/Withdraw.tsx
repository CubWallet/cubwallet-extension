import React, { useEffect, useState } from 'react';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { formatProposalExpiration } from '../../../../src/lib/proposal-wrap';
import { AmountField, AssetPickerField, CapsuleTabs, TextField } from '../components/ui';
import { loadWithdrawPermissions, type WithdrawPermView } from '../lib/account-lists';
import { lookupAccount, lookupAsset, type AssetRef } from '../lib/data';
import { useT } from '../lib/i18n';
import {
  buildWithdrawPermissionClaim, buildWithdrawPermissionCreate, buildWithdrawPermissionDelete, buildWithdrawPermissionUpdate, toChainTime,
} from '../lib/ops-build';
import { useSession } from '../lib/session';

type Tab = 'given' | 'received' | 'create';

export function WithdrawPage() {
  const t = useT();
  const s = useSession();
  const [tab, setTab] = useState<Tab>('given');
  const [given, setGiven] = useState<WithdrawPermView[]>([]);
  const [received, setReceived] = useState<WithdrawPermView[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<WithdrawPermView | null>(null);
  const [claimAmt, setClaimAmt] = useState('');
  const [authorized, setAuthorized] = useState('');
  const [asset, setAsset] = useState<AssetRef | null>(null);
  const [limit, setLimit] = useState('');
  const [periodHours, setPeriodHours] = useState('24');
  const [periods, setPeriods] = useState('30');
  const [start, setStart] = useState('');

  const reload = () => {
    if (!s.viewed) { setGiven([]); setReceived([]); return; }
    void loadWithdrawPermissions(s.viewed.id).then((r) => {
      setGiven(r.given); setReceived(r.received); setNote(r.note ?? null);
    }, (e) => setErr((e as Error).message));
  };
  useEffect(() => { reload(); }, [s.viewed?.id, s.network, s.refreshKey]);
  useEffect(() => {
    void lookupAsset('BTS').then((a) => { if (a) setAsset({ id: a.id, symbol: a.symbol, precision: a.precision }); }).catch(() => {});
  }, [s.network]);

  const run = async (ops: Array<[string, Record<string, unknown>]>) => {
    setBusy(true); setErr(null);
    try { await s.sign(ops); reload(); setEdit(null); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const rows = tab === 'received' ? received : given;

  return (
    <div className="stack" data-testid="page-withdraw">
      <section className="card">
        <div className="page-head"><h2>{t('定期提款授权', 'Withdrawal permissions')}</h2></div>
        <CapsuleTabs value={tab} onChange={setTab} items={[['given', t('我授权出去的', 'I authorized')], ['received', t('授权给我的', 'Authorized to me')], ['create', t('创建授权', 'Create')]]} testid="withdraw-tabs" />
        <p className="muted">{t('授权账户可以按周期从付款账户提取不超过上限的资产。领取由被授权账户发起。', 'The authorized account may withdraw up to the limit each period. Only the authorized account can claim.')}</p>
      </section>
      {note ? <div className="banner">{note}</div> : null}
      {tab !== 'create' ? (
        <section className="card stack" data-testid="withdraw-list">
          {rows.length === 0 ? <p className="muted">{t('没有定期提款授权。', 'No withdrawal permissions.')}</p> : rows.map((r) => (
            <div key={r.id} className="subcard" data-testid="withdraw-row">
              <div className="row-title">{r.id}</div>
              <div className="row-sub">{t('从', 'From')} {r.fromName} → {r.toName} · {formatAmount(r.limit, r.precision)} {r.symbol} / {r.periodSec}s · {t('已领本期', 'Claimed this period')} {formatAmount(r.claimed, r.precision)}</div>
              <div className="row-sub">{t('开始', 'Start')} {r.periodStart ? formatProposalExpiration(r.periodStart).local : '—'} · {t('到期', 'Expires')} {r.expiration ? formatProposalExpiration(r.expiration).local : '—'}</div>
              {tab === 'given' ? (
                <div className="actions">
                  <button type="button" className="ghost" onClick={() => { setEdit(r); setLimit(formatAmount(r.limit, r.precision).replace(/,/g, '')); setPeriodHours(String(r.periodSec / 3600)); setPeriods(String(r.periodsUntilExpiration || 1)); setStart(r.periodStart); }}>{t('修改', 'Update')}</button>
                  <button type="button" className="danger" disabled={!s.canSign || busy} onClick={() => void run([buildWithdrawPermissionDelete(r.from, r.to, r.id)])}>{t('删除', 'Delete')}</button>
                </div>
              ) : (
                <div className="stack">
                  <AmountField label={t('领取数量', 'Amount to claim')} value={claimAmt} onChange={setClaimAmt} unit={r.symbol} />
                  <div className="actions"><button type="button" className="primary" disabled={!s.canSign || busy || !claimAmt} onClick={() => void run([buildWithdrawPermissionClaim({ permissionId: r.id, from: r.from, to: s.viewed!.id, assetId: r.assetId, amount: parseAmount(claimAmt, r.precision) })])}>{t('领取', 'Claim')}</button></div>
                </div>
              )}
              {edit?.id === r.id ? (
                <div className="stack">
                  <AmountField label={t('每期上限', 'Limit per period')} value={limit} onChange={setLimit} unit={r.symbol} />
                  <AmountField label={t('周期（小时）', 'Period (hours)')} value={periodHours} onChange={setPeriodHours} />
                  <AmountField label={t('剩余期数', 'Periods until expiration')} value={periods} onChange={setPeriods} />
                  <TextField label={t('本期开始时间', 'Period start')} value={start} onChange={setStart} placeholder="YYYY-MM-DDTHH:mm:ss" />
                  <div className="actions"><button type="button" className="primary" disabled={!s.canSign || busy} onClick={() => void run([buildWithdrawPermissionUpdate({
                    from: r.from, authorized: r.to, permissionId: r.id, assetId: r.assetId,
                    limit: parseAmount(limit, r.precision), periodSec: Math.round(Number(periodHours) * 3600),
                    periods: Number(periods), start: toChainTime(start),
                  })])}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
                </div>
              ) : null}
            </div>
          ))}
        </section>
      ) : (
        <section className="card stack" data-testid="withdraw-create">
          <TextField label={t('被授权账户', 'Authorized account')} value={authorized} onChange={setAuthorized} testid="withdraw-authorized" />
          <AssetPickerField label={t('资产', 'Asset')} value={asset} onChange={setAsset} />
          <AmountField label={t('每期上限', 'Limit per period')} value={limit} onChange={setLimit} unit={asset?.symbol} icon={asset?.symbol} />
          <div className="two-col">
            <AmountField label={t('周期（小时）', 'Period (hours)')} value={periodHours} onChange={setPeriodHours} />
            <AmountField label={t('期数', 'Periods')} value={periods} onChange={setPeriods} />
          </div>
          <TextField label={t('开始时间（UTC，可空则用当前时间）', 'Start (UTC, empty = now)')} value={start} onChange={setStart} placeholder="YYYY-MM-DDTHH:mm:ss" />
          <div className="actions"><button type="button" className="primary" data-testid="withdraw-create-go" disabled={!s.canSign || busy} onClick={() => void (async () => {
            if (!s.viewed || !asset) return;
            const acc = await lookupAccount(authorized);
            if (!acc) { setErr(t('找不到被授权账户', 'Authorized account not found')); return; }
            await run([buildWithdrawPermissionCreate({
              from: s.viewed.id, authorized: acc.id, assetId: asset.id, limit: parseAmount(limit, asset.precision),
              periodSec: Math.round(Number(periodHours) * 3600), periods: Number(periods),
              start: start.trim() ? toChainTime(start) : new Date().toISOString().slice(0, 19),
            })]);
          })()}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
        </section>
      )}
      {err ? <div className="banner bad">{err}</div> : null}
    </div>
  );
}
