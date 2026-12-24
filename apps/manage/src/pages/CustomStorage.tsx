import React, { useEffect, useMemo, useState } from 'react';
import { EmptyState, SubmitHint, TextField, confirmAction, useSubmitText } from '../components/ui';
import {
  GRID_CATALOG, buildStorageRemove, buildStorageStore, downloadJson, groupByCatalog, loadAccountStorage, type StorageRecord,
} from '../lib/custom-storage-page';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';

export function CustomStoragePage() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [rows, setRows] = useState<StorageRecord[]>([]);
  const [source, setSource] = useState<'plugin' | 'history'>('plugin');
  const [open, setOpen] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [catalog, setCatalog] = useState(GRID_CATALOG);
  const [key, setKey] = useState('');
  const [json, setJson] = useState('{\n  \n}');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = () => {
    if (!s.viewed) { setRows([]); return; }
    void loadAccountStorage(s.viewed.id).then((book) => {
      setRows(book.rows);
      setSource(book.source);
    }, (e) => setErr((e as Error).message));
  };
  useEffect(() => { reload(); }, [s.viewed?.id, s.network, s.refreshKey]);

  const groups = useMemo(() => groupByCatalog(rows), [rows]);
  const keyOf = (row: StorageRecord) => `${row.catalog}\0${row.key}`;

  const sign = async (ops: Array<[string, Record<string, unknown>]>) => {
    if (!s.canSign) { setErr(s.signHint); return; }
    setBusy(true); setErr(null);
    try { await s.sign(ops); setPicked([]); reload(); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const removeRows = (targets: StorageRecord[]) => {
    if (!s.viewed || !targets.length) return;
    if (targets.some((r) => r.grid) && !confirmAction(t('即将删除 cubwallet.grid.v1 网格仓位配置，删除后自定义区间仓位可能无法还原。确认继续？', 'This deletes cubwallet.grid.v1 grid position records. Custom-range positions may no longer restore. Continue?'))) return;
    const byCat = new Map<string, string[]>();
    for (const row of targets) {
      const list = byCat.get(row.catalog) ?? [];
      list.push(row.key);
      byCat.set(row.catalog, list);
    }
    void sign([...byCat.entries()].map(([cat, keys]) => buildStorageRemove(s.viewed!.id, cat, keys)));
  };

  return (
    <div className="stack" data-testid="page-custom-storage">
      <section className="card stack">
        <div className="page-head">
          <div>
            <h2>{t('链上自定义存储', 'On-chain custom storage')}</h2>
            <p className="muted">{t('读取当前账户的 custom_operations 存储。cubwallet.grid.v1 是小熊钱包网格仓位配置，删除前会再次确认。', 'Reads this account’s custom_operations storage. cubwallet.grid.v1 holds CubWallet grid positions and asks again before delete.')}</p>
          </div>
          <button type="button" className="ghost" data-testid="storage-export-all" disabled={!rows.length} onClick={() => downloadJson('cubwallet-storage.json', rows)}>{t('导出全部 JSON', 'Export all JSON')}</button>
        </div>
        <p className="small muted">{source === 'plugin' ? t('来源：custom_operations.get_storage_info', 'Source: custom_operations.get_storage_info') : t('来源：历史扫描回退', 'Source: history scan fallback')}</p>
        {err ? <div className="banner bad">{err}</div> : null}
        {groups.length === 0 ? <EmptyState text={t('没有存储记录', 'No storage records')} /> : groups.map((group) => (
          <div key={group.catalog} className="stack" data-testid={`storage-catalog-${group.catalog}`}>
            <h3>{group.catalog}{group.grid ? ` · ${t('小熊钱包网格仓位配置', 'CubWallet grid position config')}` : ''}</h3>
            {group.grid ? <div className="banner">{t('这是小熊钱包网格仓位配置，请勿误删。', 'These records are CubWallet grid positions. Do not delete them by mistake.')}</div> : null}
            {group.rows.map((row) => (
              <div key={keyOf(row)} className="subcard" data-testid="storage-row">
                <label className="check-line">
                  <input type="checkbox" checked={picked.includes(keyOf(row))} onChange={() => setPicked((cur) => cur.includes(keyOf(row)) ? cur.filter((id) => id !== keyOf(row)) : [...cur, keyOf(row)])} />
                  <b>{row.key}</b>
                  <span className="muted small">{row.size} B{row.updated ? ` · ${row.updated}` : ''}</span>
                </label>
                <div className="actions">
                  <button type="button" className="ghost" onClick={() => setOpen(open === keyOf(row) ? '' : keyOf(row))}>{t('查看 JSON', 'View JSON')}</button>
                  <button type="button" className="ghost" onClick={() => void navigator.clipboard.writeText(row.value)}>{t('复制', 'Copy')}</button>
                  <button type="button" className="ghost" onClick={() => downloadJson(`${row.catalog}-${row.key}.json`, row.json)}>{t('导出', 'Export')}</button>
                  <button type="button" className="ghost" disabled={!s.canSign || busy} onClick={() => removeRows([row])}>{t('删除', 'Delete')}</button>
                </div>
                {open === keyOf(row) ? <pre className="json-block">{JSON.stringify(row.json, null, 2)}</pre> : null}
              </div>
            ))}
          </div>
        ))}
        <div className="actions">
          <button type="button" className="ghost" data-testid="storage-batch-delete" disabled={!s.canSign || busy || !picked.length} onClick={() => removeRows(rows.filter((r) => picked.includes(keyOf(r))))}>{t('删除所选', 'Delete selected')}</button>
        </div>
      </section>
      <section className="card stack">
        <h3>{t('新增或更新记录', 'Add or update a record')}</h3>
        <TextField label="catalog" value={catalog} onChange={setCatalog} testid="storage-catalog" />
        <TextField label="key" value={key} onChange={setKey} testid="storage-key" />
        <label className="amount-field">
          <span className="amount-label">JSON</span>
          <textarea data-testid="storage-json" className="json-input" value={json} onChange={(e) => setJson(e.target.value)} rows={8} />
        </label>
        <div className="actions">
          <button type="button" className="primary" data-testid="storage-store" disabled={!s.canSign || busy} onClick={() => {
            try { void sign([buildStorageStore(s.viewed!.id, catalog, key, json)]); }
            catch (e) { setErr((e as Error).message); }
          }}>{submitText}</button>
        </div>
        <SubmitHint hint={!s.canSign ? s.signHint : null} />
      </section>
    </div>
  );
}
