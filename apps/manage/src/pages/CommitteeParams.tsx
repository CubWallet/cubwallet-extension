import React, { useEffect, useState } from 'react';
import { HelpTip, SubmitHint, useSubmitText } from '../components/ui';
import { gloss } from '../../../../src/lib/glossary';
import { chain } from '../lib/chain';
import { buildCommitteeParamsProposal, prettyParameters } from '../lib/committee-params';
import { useT } from '../lib/i18n';
import { loadProposalParams } from '../lib/proposal-data';
import { useSession } from '../lib/session';

export function CommitteeParamsPanel() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText(t('提交理事会提案', 'Submit committee proposal'));
  const [open, setOpen] = useState(false);
  const [json, setJson] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    void chain.db<Record<string, unknown>>('get_global_properties').then((gp) => {
      setJson(prettyParameters(gp?.parameters ?? gp));
      setErr(null);
    }, (e) => setErr((e as Error).message));
  }, [open, s.network]);

  return (
    <div className="subcard" data-testid="committee-params">
      <div className="page-head">
        <h3 className="page-title-row">{t('修改全局链参数（提案）', 'Update global chain parameters (proposal)')}<HelpTip text={gloss(t, 'committee')} /></h3>
        <button type="button" className="ghost" data-testid="committee-params-toggle" onClick={() => setOpen((v) => !v)}>{open ? t('收起', 'Close') : t('展开', 'Open')}</button>
      </div>
      {open ? (
        <>
          <p className="muted">{t('默认填入当前链上参数。修改需要的字段后，会构造 committee_member_update_global_parameters，并包装成由理事会账户 1.2.0 批准的提案。', 'The editor starts from the current on-chain parameters. After you edit fields, the page builds committee_member_update_global_parameters and wraps it as a proposal for committee account 1.2.0 to approve.')}</p>
          <textarea className="json-input" data-testid="committee-params-json" rows={16} value={json} onChange={(e) => setJson(e.target.value)} />
          {err ? <div className="banner bad">{err}</div> : null}
          <div className="actions">
            <button type="button" className="primary" data-testid="committee-params-go" disabled={!s.canSign || busy} onClick={() => void (async () => {
              if (!s.viewed) return;
              setBusy(true); setErr(null);
              try {
                const params = await loadProposalParams();
                const parsed = JSON.parse(json);
                const proposal = buildCommitteeParamsProposal({
                  parameters: parsed,
                  feePayingAccount: s.viewed.id,
                  days: s.propose.days || '7',
                  review: s.propose.review,
                  maxLifetime: params.maxLifetime,
                  headTime: params.headTime,
                });
                await s.sign([proposal]);
              } catch (e) { setErr((e as Error).message); }
              finally { setBusy(false); }
            })()}>{submitText}</button>
          </div>
          <SubmitHint hint={!s.canSign ? s.signHint : null} />
        </>
      ) : null}
    </div>
  );
}
