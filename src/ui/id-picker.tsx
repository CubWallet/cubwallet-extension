import React, { useState } from 'react';
import { useT } from './prefs';

export interface PickChoice { id: string; title: string; sub?: string }

/** Searchable object list, with a manual id field behind an advanced toggle. */
export function ObjectPicker({
  testId, value, onPick, choices, placeholder, manualPlaceholder, manualTestId,
}: {
  testId: string;
  value: string;
  onPick: (id: string) => void;
  choices: PickChoice[];
  placeholder: string;
  manualPlaceholder: string;
  manualTestId?: string;
}) {
  const t = useT();
  const [q, setQ] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const needle = q.trim().toLowerCase();
  const shown = choices.filter((c) => !needle || `${c.id} ${c.title} ${c.sub ?? ''}`.toLowerCase().includes(needle)).slice(0, 40);
  return (
    <div className="picker" data-testid={testId}>
      <label className="search"><input data-testid={`${testId}-q`} value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} spellCheck={false} /></label>
      {shown.length ? (
        <ul className="pick-list">
          {shown.map((c) => (
            <li key={c.id}>
              <button type="button" className={value === c.id ? 'on' : ''} data-testid={`${testId}-item`} onClick={() => onPick(c.id)}>
                <b className="break">{c.title}</b>
                <span className="menu-sub break">{c.sub ? `${c.sub} · ` : ''}{c.id}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="small muted">{t('没有匹配的对象', 'No matching objects')}</p>}
      <label className="check-line">
        <input type="checkbox" data-testid={`${testId}-advanced`} checked={advanced} onChange={(e) => setAdvanced(e.target.checked)} />
        {t('高级:手动输入 ID', 'Advanced: enter an id manually')}
      </label>
      {advanced ? <input data-testid={manualTestId ?? `${testId}-manual`} value={value} onChange={(e) => onPick(e.target.value.trim())} placeholder={manualPlaceholder} spellCheck={false} /> : null}
    </div>
  );
}
