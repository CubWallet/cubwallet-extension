import React, { useRef, useState } from 'react';
import { useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';
import { planCancels, sendCancelPlan, type CancelPlan, type OpenOrderLike } from '../lib/cancel-batch';
import type { Lookup } from '../lib/activity';
import { formatAmount } from '../../../../src/lib/amount';
import { Icon, explorer, useToast } from './ui';

/** Confirm count, markets and returned balances, then sign one or more cancel batches. */
export function CancelOrdersDialog({ accountId, orders, look, onClose }: {
  accountId: string;
  orders: OpenOrderLike[];
  look: Lookup;
  onClose: () => void;
}) {
  const t = useT();
  const w = useWallet();
  const toast = useToast();
  const [snapshot] = useState(orders);
  const [submitted, setSubmitted] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const lock = useRef(false);

  const submittedSet = new Set(submitted);
  const live = new Set(w.orders.map((o) => o.id));
  const pending = snapshot.filter((o) => !submittedSet.has(o.id) && live.has(o.id));
  const skipped = snapshot.filter((o) => !submittedSet.has(o.id) && !live.has(o.id)).length;

  let planErr = false;
  let plan: CancelPlan | null = null;
  if (pending.length) {
    try { plan = planCancels(accountId, pending, look); } catch { planErr = true; }
  }

  const sym = (id: string) => look(id)?.symbol ?? id;
  const amt = (id: string, raw: bigint) => {
    const meta = look(id);
    return meta ? `${formatAmount(raw, meta.precision)} ${meta.symbol}` : `${raw.toString()} ${id}`;
  };

  const close = () => { if (!lock.current) onClose(); };
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !lock.current) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async () => {
    if (!plan || lock.current) return;
    lock.current = true;
    setBusy(true);
    setNote(null);
    toast.clear();
    const ids = plan.orderIds;
    const batches = plan.batches;
    const already = submitted.length;
    let closing = false;
    try {
      const r = await sendCancelPlan(batches, (ops) => w.sign(ops), (i, n) => {
        setStep(t(`正在提交第 ${i + 1}/${n} 笔…`, `Submitting transaction ${i + 1} of ${n}…`));
      });
      setSubmitted((prev) => [...prev, ...ids.slice(0, r.cancelled)]);
      await w.refresh().catch(() => {});
      const totalOk = already + r.cancelled;
      if (r.failed === 0) {
        toast.clear();
        toast({
          kind: 'ok',
          text: t(`已提交撤销 ${totalOk} 笔挂单`, `Submitted cancel for ${totalOk} orders`),
          link: r.txids[0] ? explorer('tx', r.txids[0]) : undefined,
        });
        closing = true;
        onClose();
        return;
      }
      setNote(r.cancelled === 0
        ? t(`没有提交：${r.error ?? ''}`, `Nothing was submitted: ${r.error ?? ''}`)
        : t(`已提交 ${totalOk} 笔，其余 ${r.failed} 笔未完成：${r.error ?? ''}`, `Submitted ${totalOk} orders. ${r.failed} were not sent: ${r.error ?? ''}`));
      if (r.cancelled > 0) {
        toast({
          kind: 'err',
          text: t(`部分撤单未完成（已提交 ${totalOk} 笔）`, `Some cancels did not finish (${totalOk} submitted)`),
          link: r.txids[0] ? explorer('tx', r.txids[0]) : undefined,
        });
      }
    } finally {
      if (!closing) {
        lock.current = false;
        setBusy(false);
        setStep(null);
      }
    }
  };

  const markets = plan?.markets ?? [];
  const shown = markets.slice(0, 12);
  const more = markets.length - shown.length;
  const left = plan?.orderIds.length ?? 0;

  return (
    <div className="modal-veil" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }} data-testid="cancel-dialog">
      <div className="modal panel cancel-modal" role="dialog" aria-modal="true" aria-labelledby="cancel-title">
        <header className="panel-head">
          <h3 id="cancel-title">{t('确认撤单', 'Confirm cancel')}</h3>
          <button type="button" className="icon-btn" onClick={close} disabled={busy} aria-label={t('关闭', 'Close')}><Icon name="close" /></button>
        </header>
        {planErr ? <div className="err-box small cancel-scroll">{t('无法生成撤单交易', 'Could not build the cancel transaction')}</div> : !plan ? (
          <p className="muted small cancel-scroll" data-testid="cancel-none">{submitted.length
            ? t(`已提交撤销 ${submitted.length} 笔挂单。`, `Submitted cancel for ${submitted.length} orders.`)
            : t('这些挂单已经不在。', 'These orders are no longer open.')}</p>
        ) : (
          <>
            <div className="cancel-scroll">
              <dl className="cancel-list">
                <div><dt>{t('挂单数量', 'Orders')}</dt><dd data-testid="cancel-count">{left}</dd></div>
                <div><dt>{t('市场', 'Markets')}</dt><dd data-testid="cancel-markets">{shown.map((m) => `${sym(m.token)}/${sym(m.quote)} × ${m.count}`).join(', ')}{more > 0 ? t(`，另有 ${more} 个市场`, `, and ${more} more markets`) : ''}</dd></div>
                <div><dt>{t('退回数量', 'Returned')}</dt><dd data-testid="cancel-returned">{plan.returned.map((r) => amt(r.assetId, r.raw)).join(' · ') || '—'}</dd></div>
              </dl>
              {submitted.length ? <p className="muted small" data-testid="cancel-progress">{t(`已提交 ${submitted.length} 笔，还剩 ${left} 笔。`, `Submitted ${submitted.length}. ${left} still to send.`)}</p> : null}
              {skipped ? <p className="muted small" data-testid="cancel-skipped">{t(`${skipped} 笔已经不在挂单里，会跳过。`, `${skipped} orders are no longer open and will be skipped.`)}</p> : null}
              {(plan.batches.length > 1) ? (
                <p className="warn-box small" data-testid="cancel-split">{submitted.length ? t(
                  `还剩 ${left} 笔，将分成 ${plan.batches.length} 笔交易提交，钱包会依次确认 ${plan.batches.length} 次。`,
                  `The remaining ${left} orders will be sent as ${plan.batches.length} transactions. The wallet will ask you to confirm ${plan.batches.length} times.`,
                ) : t(
                  `共 ${left} 笔，将分成 ${plan.batches.length} 笔交易提交，钱包会依次确认 ${plan.batches.length} 次。`,
                  `These ${left} orders will be sent as ${plan.batches.length} transactions. The wallet will ask you to confirm ${plan.batches.length} times.`,
                )}</p>
              ) : (
                <p className="muted small" data-testid="cancel-once">{submitted.length
                  ? t('剩余挂单合并为一笔交易，只需再确认一次。', 'The remaining orders go in one transaction, so you confirm once more.')
                  : t('这些挂单合并为一笔交易，只需确认一次。', 'These orders go in one transaction, so you confirm once.')}</p>
              )}
              <p className="muted fine">{t('退回的是未成交部分。网络手续费在钱包确认窗口中单独计算。网页不接触私钥。', 'The amounts above are the unfilled balances returned to you. The wallet shows the network fee in its confirmation window. This page never sees your keys.')}</p>
            </div>
            <div className="cancel-actions">
              {note ? <div className="err-box small" role="alert" data-testid="cancel-result">{note}</div> : null}
              <button type="button" className="cta buy" disabled={busy} onClick={() => void submit()} data-testid="cancel-confirm">
                {busy ? (step ?? t('等待钱包确认…', 'Waiting for wallet…')) : submitted.length ? t('继续提交剩余挂单', 'Continue with the rest') : t('确认撤单', 'Confirm cancel')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
