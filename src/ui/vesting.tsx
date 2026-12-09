import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { PageHeader, TxSuccess } from './kit';
import { formatAmount, parseAmount, shownError } from '../lib/amount';
import { localizeError } from '../lib/error-en';
import { VESTING_KIND_LABEL } from '../lib/vesting';
import type { VestingBook } from '../background/extra-data';
import type { WalletState } from '../lib/messages';
import { ConfirmOps, useOpsFlow } from './ops-flow';
import { usePropose } from './propose';

export function VestingScreen({ state, accountId, watchOnly, onBack }: { state: WalletState; accountId: string; watchOnly: boolean; onBack: () => void }) {
  const t = useT();
  const { lang } = usePrefs();
  const explorer = useExplorer(state.network);
  const flow = useOpsFlow(accountId);
  const propose = usePropose(accountId, state.accounts.filter((a) => a.network === state.network));
  const load = useAsync();
  const [book, setBook] = useState<VestingBook | null>(null);
  const [pick, setPick] = useState<string>('');
  const [amount, setAmount] = useState('');
  const reload = () => load.run(async () => setBook(await send<VestingBook>({ type: 'getVestingBalances', accountId })));
  useEffect(() => { void reload(); }, [accountId]);
  const row = book?.rows.find((r) => r.id === pick) ?? null;

  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={t('提取已提交', 'Withdrawal submitted')} message={t('交易已提交。可在区块浏览器查看。', 'Submitted. View it in the explorer.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={() => { flow.setStep('form'); void reload(); }} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (flow.step === 'confirm' && flow.preview) {
    return <ConfirmOps title={t('确认提取锁仓余额', 'Confirm vesting withdrawal')} preview={flow.preview} operations={flow.ops} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={state.accounts.find((a) => a.id === accountId)?.name ?? ''} requiresOwner={flow.preview.requiresOwner} onBack={flow.backToForm} onSubmit={flow.runExecute} />;
  }

  const submit = async () => {
    if (!row) throw new Error(t('请选择一笔锁仓余额', 'Choose a vesting balance'));
    const raw = parseAmount(amount, row.precision);
    if (raw > BigInt(row.withdrawable)) throw new Error(t('超过当前可提取数量', 'Above the amount withdrawable now'));
    const packed = await propose.wrap([['vesting_balance_withdraw', {
      fee: { amount: 0, asset_id: '1.3.0' },
      vesting_balance: row.id,
      owner: accountId,
      amount: { amount: raw.toString(), asset_id: row.assetId },
    }]]);
    void flow.runPreview(packed.operations, packed.signer);
  };

  return (
    <div className="screen" data-testid="defi-vesting">
      <PageHeader title={t('锁仓余额', 'Vesting balances')} onBack={onBack} />
      <div className="screen-body">
        <p className="small muted">{t('可提取数量按链上规则用当前时间计算。类型由锁仓策略推断:线性为预算项目,与手续费返还周期一致的为返还,一天的币天为见证人报酬。', 'Withdrawable amounts use chain time. The kind is inferred from the policy: linear is a worker, the cashback period is cashback, and a one-day coin-days balance is witness pay.')}</p>
        <ErrorBox error={load.error} />
        {book?.note.unsupported ? <div className="warn" data-testid="vesting-unsupported">{t('当前节点没有锁仓余额接口。', 'This node has no vesting-balance API.')}</div> : null}
        {book?.note.error && !book.note.unsupported ? <div className="warn">{localizeError(book.note.error, lang)}</div> : null}
        {book && book.rows.length === 0 && !book.note.unsupported ? <div className="empty">{t('没有锁仓余额', 'No vesting balances')}</div> : null}
        <ul className="card-list" data-testid="vesting-list">
          {(book?.rows ?? []).map((r) => {
            const lab = VESTING_KIND_LABEL[r.kind];
            const open = pick === r.id;
            return (
              <li key={r.id} data-testid="vesting-row" className={open ? 'order-li selected' : undefined}>
                <button type="button" className="card-hit" onClick={() => { setPick(r.id); setAmount(formatAmount(r.withdrawable, r.precision).replace(/,/g, '')); }}>
                  <b>{lab ? t(lab.zh, lab.en) : r.kind} · {r.symbol}</b>
                  <span className="menu-sub">{r.id}</span>
                  <span className="menu-sub">{t('总额', 'Total')} {formatAmount(r.total, r.precision)} · {t('现在可取', 'Withdrawable now')} {formatAmount(r.withdrawable, r.precision)}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {row && BigInt(row.withdrawable) > 0n ? (
          <label className="field"><span className="field-label">{t('提取数量', 'Amount to withdraw')}</span>
            <div className="field-row">
              <input className="grow" data-testid="vesting-amount" value={amount} onChange={(e) => setAmount(e.target.value.trim())} inputMode="decimal" />
              <button type="button" data-testid="vesting-max" onClick={() => setAmount(formatAmount(row.withdrawable, row.precision).replace(/,/g, ''))}>{t('最大', 'Max')}</button>
            </div>
          </label>
        ) : null}
        {propose.bar}
        <ErrorBox error={flow.previewRun.error} />
        <button className="primary big" data-testid="vesting-continue" disabled={watchOnly || flow.previewRun.busy || !row || BigInt(row?.withdrawable ?? '0') <= 0n || !amount} onClick={() => void submit().catch((e) => flow.previewRun.setError(shownError(e, t)))}>{flow.previewRun.busy ? t('准备中…', 'Preparing…') : t('继续', 'Continue')}</button>
      </div>
    </div>
  );
}
