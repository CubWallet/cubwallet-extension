import React, { useEffect } from 'react';
import { AmountField, HelpTip, TextField } from './ui';
import { gloss } from '../../../../src/lib/glossary';
import { useT } from '../lib/i18n';
import { proposeToggleVisible } from '../lib/propose';
import { useSession } from '../lib/session';

export function ProposeToggle() {
  const t = useT();
  const s = useSession();
  useEffect(() => {
    if (s.viewed && !s.propose.payer) s.setPropose({ payer: s.viewed.id });
  }, [s.viewed?.id, s.propose.payer]);
  if (!s.viewed) return null;
  if (!proposeToggleVisible(s.walletStatus, !!s.connected)) return null;
  return (
    <div className="propose-toggle" data-testid="propose-bar">
      <label className="check-line propose-toggle-line">
        <input type="checkbox" data-testid="propose-toggle" checked={s.propose.on} onChange={(e) => s.setPropose({ on: e.target.checked, payer: s.propose.payer || s.viewed!.id })} />
        {t('改为提案', 'Submit as proposal')}<HelpTip text={gloss(t, 'reviewPeriod')} />
      </label>
      {s.propose.on ? (
        <div className="stack propose-toggle-fields">
          <div className="banner propose-on" data-testid="propose-active">{t('提案模式已开启：本页提交会包装成提案，批准足够后才执行。提交成功或切换账户后会自动关闭。', 'Proposal mode is on: submits from this page are wrapped as a proposal and run after enough approvals. It turns off after a successful submit or when you switch accounts.')}</div>
          <TextField label={t('支付手续费的账户', 'Fee-paying account')} value={s.propose.payer} onChange={(v) => s.setPropose({ payer: v })} testid="propose-payer" placeholder={s.viewed.name} />
          <div className="two-col">
            <AmountField label={t('有效期（天）', 'Lifetime (days)')} value={s.propose.days} onChange={(v) => s.setPropose({ days: v })} testid="propose-days" tip={gloss(t, 'proposalLifetime')} />
            <AmountField label={t('审核期（秒，可空）', 'Review period (seconds, optional)')} value={s.propose.review} onChange={(v) => s.setPropose({ review: v })} testid="propose-review" tip={gloss(t, 'reviewPeriod')} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** @deprecated Use ProposeToggle next to submit actions. */
export function ProposeBar() {
  return <ProposeToggle />;
}
