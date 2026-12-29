/** Import a 12-word or 24-word seed, then scan SLIP-0048 account indexes. */
import React, { useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT } from './prefs';
import { PasswordField } from './unlock-fields';
import type { HdDiscoverHit, HdDiscoverResult } from '../lib/messages';

export function SeedImportForm({ walletPassword, onImported }: { walletPassword?: string; onImported: (names: string[]) => void }) {
  const t = useT();
  const [mnemonic, setMnemonic] = useState('');
  const [pw, setPw] = useState(walletPassword ?? '');
  const [scan, setScan] = useState<HdDiscoverResult | null>(null);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const { busy, error, run } = useAsync();

  const start = () => run(async () => {
    const imported = await send<{ seedId: string }>({ type: 'importSeedMnemonic', mnemonic, password: pw });
    const result = await send<HdDiscoverResult>({ type: 'discoverSeedAccounts', seedId: imported.seedId, password: pw, startIndex: 0 });
    setScan(result);
    setPicked(Object.fromEntries(result.hits.map((h) => [hitKey(h), true])));
  });

  const more = () => run(async () => {
    if (!scan) return;
    const result = await send<HdDiscoverResult>({ type: 'discoverSeedAccounts', seedId: scan.seedId, password: pw, startIndex: scan.scannedTo });
    const hits = [...scan.hits, ...result.hits];
    setScan({ ...result, hits });
    setPicked((prev) => ({ ...prev, ...Object.fromEntries(result.hits.map((h) => [hitKey(h), true])) }));
  });

  const importPicked = () => run(async () => {
    if (!scan) return;
    const accounts = scan.hits.filter((h) => picked[hitKey(h)]).map((h) => ({ name: h.name, accountIndex: h.accountIndex }));
    const added = await send<{ name: string }[]>({ type: 'importDiscoveredHdAccounts', seedId: scan.seedId, password: pw, accounts });
    setMnemonic('');
    onImported(added.map((a) => a.name));
  });

  return (
    <div className="import-form" data-testid="seed-import">
      <h2>{t('导入种子助记词', 'Import a seed phrase')}</h2>
      <label className="field">
        <span className="field-label">{t('12 或 24 个词', '12 or 24 words')}</span>
        <textarea data-testid="seed-import-words" value={mnemonic} onChange={(e) => { setMnemonic(e.target.value); setScan(null); }} rows={4} autoComplete="off" spellCheck={false} />
      </label>
      <label className="field">
        <span className="field-label">{t('钱包密码', 'Wallet password')}</span>
        <PasswordField testid="seed-import-pw" value={pw} onChange={setPw} autoComplete="current-password" />
      </label>
      <ErrorBox error={error} />
      {!scan ? <button className="primary" type="button" data-testid="seed-import-scan" disabled={busy || !mnemonic || !pw} onClick={() => void start()}>{busy ? t('正在链上查找账户…', 'Looking up accounts on chain…') : t('查找账户', 'Find accounts')}</button> : null}
      {scan ? (
        <div data-testid="seed-import-result">
          <p className="small muted">{t(`已扫描序号 0–${Math.max(0, scan.scannedTo - 1)}`, `Scanned indexes 0–${Math.max(0, scan.scannedTo - 1)}`)}</p>
          <p>{t(`找到 ${scan.hits.length} 个账户`, `Found ${scan.hits.length} accounts`)}</p>
          {scan.hits.length === 0 ? <p className="note" data-testid="seed-import-empty">{t('没有找到由该种子派生的链上账户。若这是账户备份短语，请改用「助记词 / 脑密钥」或「账户名 + 密码」。', 'No on-chain accounts derived from this seed were found. If this is an account backup phrase, use “Mnemonic / brain key” or “Account name + password” instead.')}</p> : null}
          <ul className="list">
            {scan.hits.map((h) => (
              <li key={hitKey(h)}>
                <label className="check">
                  <input type="checkbox" data-testid="seed-import-hit" checked={!!picked[hitKey(h)]} onChange={(e) => setPicked({ ...picked, [hitKey(h)]: e.target.checked })} />
                  <span>{h.name} · #{h.accountIndex} · {h.roles.join(' / ')}</span>
                </label>
              </li>
            ))}
          </ul>
          {scan.canContinue ? <button type="button" data-testid="seed-import-more" disabled={busy} onClick={() => void more()}>{t('继续扫描', 'Continue scanning')}</button> : null}
          {scan.stopReason === 'cap' ? <p className="small muted">{t('已到上限', 'Scan limit reached')}</p> : null}
          <button className="primary" type="button" data-testid="seed-import-submit" disabled={busy || !scan.hits.some((h) => picked[hitKey(h)])} onClick={() => void importPicked()}>{t('导入所选账户', 'Import selected accounts')}</button>
        </div>
      ) : null}
    </div>
  );
}

function hitKey(h: HdDiscoverHit) {
  return `${h.accountIndex}:${h.name}`;
}
