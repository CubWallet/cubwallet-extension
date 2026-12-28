import React, { useEffect, useState } from 'react';
import { send } from './common';
import { useT } from './prefs';
import { HelpTip } from './kit';
import { gloss } from '../lib/glossary';
import { buildProposalCreate, expirationFromHead } from '../lib/proposal-wrap';
import type { ProposalParams } from '../lib/messages';

/** Optional "submit this form as a proposal" controls shared by wallet operation screens. */
export function usePropose(accountId: string, accounts: { id: string; name: string; watchOnly?: boolean }[]) {
  const t = useT();
  const [on, setOn] = useState(false);
  const [payer, setPayer] = useState(accountId);
  const [days, setDays] = useState('7');
  const [review, setReview] = useState('');
  useEffect(() => { setPayer(accountId); }, [accountId]);
  const signers = accounts.filter((a) => !a.watchOnly);
  const wrap = async (ops: unknown[]): Promise<{ signer: string; operations: unknown[] }> => {
    if (!on) return { signer: accountId, operations: ops };
    const params = await send<ProposalParams>({ type: 'getProposalParams' });
    const d = Number(days);
    if (!Number.isFinite(d) || d <= 0) throw new Error(t('有效期必须大于 0 天', 'Lifetime must be > 0 days'));
    const life = Math.round(d * 86400);
    if (life > params.maxLifetime) throw new Error(t(`有效期最长 ${Math.floor(params.maxLifetime / 86400)} 天`, `Max lifetime ${Math.floor(params.maxLifetime / 86400)} days`));
    const rv = review.trim() === '' ? null : Number(review);
    if (rv != null && (!Number.isInteger(rv) || rv < 0)) throw new Error(t('审核期必须是非负整数(秒)', 'Review period must be a non-negative integer (seconds)'));
    if (rv != null && rv >= life) throw new Error(t('审核期必须短于有效期', 'Review period must be shorter than the lifetime'));
    const built = buildProposalCreate({
      feePayingAccount: payer,
      expirationTime: expirationFromHead(params.headTime, life),
      reviewPeriodSeconds: rv,
      operations: ops,
    });
    return { signer: payer, operations: [['proposal_create', built[1]]] };
  };
  const bar = (
    <div className="form-card" data-testid="propose-bar">
      <label className="check-line">
        <input type="checkbox" data-testid="propose-toggle" checked={on} onChange={(e) => setOn(e.target.checked)} />
        {t('改为提案(批准足够后才执行)', 'Submit as a proposal (runs after enough approvals)')}<HelpTip text={gloss(t, 'reviewPeriod')} />
      </label>
      {on ? (
        <div className="stack">
          <label className="field"><span className="field-label">{t('支付手续费的账户', 'Fee-paying account')}</span>
            <select data-testid="propose-payer" value={payer} onChange={(e) => setPayer(e.target.value)}>
              {signers.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <div className="field-row">
            <label className="field grow"><span className="field-label page-title-row">{t('有效期(天)', 'Lifetime (days)')}<HelpTip text={gloss(t, 'proposalLifetime')} /></span>
              <input data-testid="propose-days" value={days} onChange={(e) => setDays(e.target.value.trim())} inputMode="decimal" /></label>
            <label className="field grow"><span className="field-label page-title-row">{t('审核期(秒,可空)', 'Review period (seconds, optional)')}<HelpTip text={gloss(t, 'reviewPeriod')} /></span>
              <input data-testid="propose-review" value={review} onChange={(e) => setReview(e.target.value.trim())} inputMode="numeric" placeholder={t('无', 'none')} /></label>
          </div>
        </div>
      ) : null}
    </div>
  );
  return { on, bar, wrap };
}
