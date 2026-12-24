import React, { useEffect } from 'react';
import { AmountField, TextField } from './ui';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';

export function ProposeBar() {
  const t = useT();
  const s = useSession();
  useEffect(() => {
    if (s.viewed && !s.propose.payer) s.setPropose({ payer: s.viewed.id });
  }, [s.viewed?.id, s.propose.payer]);
  if (!s.viewed) return null;
  if (s.walletStatus === 'none' || s.walletStatus === 'detecting' || !s.connected) return null;
  return (
    <section className="card" data-testid="propose-bar">
      <label className="check-line">
        <input type="checkbox" data-testid="propose-toggle" checked={s.propose.on} onChange={(e) => s.setPropose({ on: e.target.checked, payer: s.propose.payer || s.viewed!.id })} />
        {t('改为提案（批准足够后才执行）', 'Submit as a proposal (runs after enough approvals)')}
      </label>
      {s.propose.on ? (
        <div className="stack" style={{ marginTop: 12 }}>
          <div className="banner propose-on" data-testid="propose-active">{t('提案模式已开启：本页提交会包装成提案，批准足够后才执行。提交成功或切换账户后会自动关闭。', 'Proposal mode is on: submits from this page are wrapped as a proposal and run after enough approvals. It turns off after a successful submit or when you switch accounts.')}</div>
          <TextField label={t('支付手续费的账户', 'Fee-paying account')} value={s.propose.payer} onChange={(v) => s.setPropose({ payer: v })} testid="propose-payer" placeholder={s.viewed.name} />
          <div className="two-col">
            <AmountField label={t('有效期（天）', 'Lifetime (days)')} value={s.propose.days} onChange={(v) => s.setPropose({ days: v })} testid="propose-days" />
            <AmountField label={t('审核期（秒，可空）', 'Review period (seconds, optional)')} value={s.propose.review} onChange={(v) => s.setPropose({ review: v })} testid="propose-review" />
          </div>
          <p className="small muted">{t('勾选后，本页提交的链上操作会包装成提案，由多签成员批准后才执行。当前账户支付提案手续费，除非上面另填付款账户。', 'When checked, operations from this page are wrapped as a proposal and run only after approvals. This account pays the proposal fee unless another payer is entered above.')}</p>
        </div>
      ) : null}
    </section>
  );
}
