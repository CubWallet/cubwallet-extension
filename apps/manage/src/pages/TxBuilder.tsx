import React, { useMemo, useState } from 'react';
import { SubmitHint, useSubmitText } from '../components/ui';
import { downloadText } from '../lib/activity';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { TX_TEMPLATES, emptyOp, exportTxJson, importTxJson, moveOp, supportedOpNames, validateOps, type BuiltOp } from '../lib/tx-builder';

export function TxBuilderPage() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [ops, setOps] = useState<BuiltOp[]>([emptyOp('transfer')]);
  const [pick, setPick] = useState('transfer');
  const [importText, setImportText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const names = useMemo(() => supportedOpNames(), []);
  const check = useMemo(() => validateOps(ops), [ops]);

  const submit = async () => {
    if (!s.canSign) { setErr(s.signHint); return; }
    if (!check.ok) { setErr(check.error); return; }
    setBusy(true); setErr(null);
    try { await s.sign(check.named); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div className="stack" data-testid="page-tx-builder">
      <section className="card stack">
        <h2>{t('高级交易构建器', 'Transaction builder')}</h2>
        <p className="muted">{t('在一笔交易里按顺序组合多个操作。勾选顶部「改为提案」后，整组操作会包装进一笔提案。', 'Combine operations in order in one transaction. With “Submit as a proposal” checked, the whole set is wrapped into one proposal.')}</p>
        <div className="chip-row">
          {TX_TEMPLATES.map((tpl) => (
            <button key={tpl.name} type="button" className="chip" data-testid={`tx-tpl-${tpl.name}`} onClick={() => setOps((cur) => [...cur, emptyOp(tpl.name)])}>{t(tpl.zh, tpl.en)}</button>
          ))}
        </div>
        <div className="two-col">
          <label className="amount-field">
            <span className="amount-label">{t('从全部非虚拟操作中选择', 'Choose any non-virtual operation')}</span>
            <span className="amount-box">
              <select data-testid="tx-op-select" value={pick} onChange={(e) => setPick(e.target.value)}>
                {names.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </span>
          </label>
          <div className="actions" style={{ alignItems: 'flex-end' }}>
            <button type="button" className="ghost" data-testid="tx-add-op" onClick={() => setOps((cur) => [...cur, emptyOp(pick)])}>{t('添加操作', 'Add operation')}</button>
          </div>
        </div>
        {ops.map((op, i) => (
          <div key={`${op.name}-${i}`} className="subcard" data-testid="tx-op-card">
            <div className="page-head">
              <b>{i + 1}. {op.name}</b>
              <div className="row-actions">
                <button type="button" className="ghost" onClick={() => setOps((cur) => moveOp(cur, i, -1))}>{t('上移', 'Up')}</button>
                <button type="button" className="ghost" onClick={() => setOps((cur) => moveOp(cur, i, 1))}>{t('下移', 'Down')}</button>
                <button type="button" className="ghost" onClick={() => setOps((cur) => [...cur.slice(0, i + 1), { ...cur[i]! }, ...cur.slice(i + 1)])}>{t('复制', 'Copy')}</button>
                <button type="button" className="ghost" onClick={() => setOps((cur) => cur.filter((_, j) => j !== i))}>{t('删除', 'Delete')}</button>
              </div>
            </div>
            <textarea className="json-input" data-testid={`tx-op-json-${i}`} rows={8} value={op.json} onChange={(e) => setOps((cur) => cur.map((row, j) => j === i ? { ...row, json: e.target.value } : row))} />
          </div>
        ))}
        {!check.ok ? <div className="banner bad" data-testid="tx-validate">{check.error}</div> : <div className="banner ok">{t('本地校验通过', 'Local validation passed')}</div>}
        <div className="actions">
          <button type="button" className="ghost" data-testid="tx-export" onClick={() => { try { downloadText('cubwallet-tx.json', exportTxJson(ops), 'application/json;charset=utf-8'); setErr(null); } catch (e) { setErr((e as Error).message); } }}>{t('导出交易 JSON', 'Export transaction JSON')}</button>
        </div>
        <label className="amount-field">
          <span className="amount-label">{t('导入交易 JSON', 'Import transaction JSON')}</span>
          <textarea className="json-input" data-testid="tx-import" rows={6} value={importText} onChange={(e) => setImportText(e.target.value)} />
        </label>
        <div className="actions">
          <button type="button" className="ghost" data-testid="tx-import-go" onClick={() => { try { setOps(importTxJson(importText)); setErr(null); } catch (e) { setErr((e as Error).message); } }}>{t('导入', 'Import')}</button>
          <button type="button" className="primary" data-testid="tx-submit" disabled={!s.canSign || busy || !check.ok} onClick={() => void submit()}>{submitText}</button>
        </div>
        {err ? <div className="banner bad">{err}</div> : null}
        <SubmitHint hint={!s.canSign ? s.signHint : null} />
      </section>
    </div>
  );
}
