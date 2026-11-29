import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox, Field } from './common';
import type { SettingsView } from '../lib/messages';
import type { NodeProbe } from '../lib/chain';
import { NETWORKS, NetworkId } from '../lib/networks';

/** Minimal settings panels (preferences, nodes, ES). The visual redesign will replace the markup, not the APIs. */
export function useSettings() {
  const [s, setS] = useState<SettingsView | null>(null);
  const { busy, error, run } = useAsync();
  useEffect(() => { void run(async () => setS(await send({ type: 'getSettings' }))); }, []);
  return { s, setS, busy, error, run };
}

export function PreferencesPanel() {
  const { s, setS, error, run } = useSettings();
  if (!s) return <ErrorBox error={error} />;
  const p = s.preferences;
  const upd = (prefs: Record<string, unknown>) => void run(async () => setS(await send({ type: 'updatePreferences', prefs })));
  return (
    <div className="panel" data-testid="prefs">
      <h2>偏好设置</h2>
      <Field label="语言"><select data-testid="pref-language" value={p.language} onChange={(e) => upd({ language: e.target.value })}><option value="zh">中文</option><option value="en">English(界面翻译待做)</option></select></Field>
      <Field label="计价货币显示"><select data-testid="pref-currency" value={p.currency} onChange={(e) => upd({ currency: e.target.value })}><option value="none">不显示</option><option value="BTS">BTS</option><option value="USD">USD</option><option value="CNY">CNY</option></select></Field>
      <Field label="主题"><select data-testid="pref-theme" value={p.theme} onChange={(e) => upd({ theme: e.target.value })}><option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select></Field>
      <Field label="默认网络(浏览器启动时)"><select data-testid="pref-network" value={p.defaultNetwork} onChange={(e) => upd({ defaultNetwork: e.target.value })}>{Object.values(NETWORKS).map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}</select></Field>
      <label className="ob-check"><input type="checkbox" data-testid="pref-hidezero" checked={p.hideZeroBalances} onChange={(e) => upd({ hideZeroBalances: e.target.checked })} /> 隐藏余额为 0 的资产</label>
      <AutoLock minutes={p.autoLockMinutes} onSave={(m) => upd({ autoLockMinutes: m })} />
      <ErrorBox error={error} />
    </div>
  );
}
function AutoLock({ minutes, onSave }: { minutes: number; onSave: (m: number) => void }) {
  const [v, setV] = useState(String(minutes));
  return (
    <Field label="自动锁定(分钟,1~240)">
      <div className="row"><input data-testid="pref-autolock" value={v} onChange={(e) => setV(e.target.value)} /><button onClick={() => onSave(Number(v))}>保存</button></div>
    </Field>
  );
}

export function NodesPanel({ network }: { network: NetworkId }) {
  const { s, setS, error, run } = useSettings();
  const [probes, setProbes] = useState<Record<string, NodeProbe | 'testing'>>({});
  const [newUrl, setNewUrl] = useState('');
  const [es, setEs] = useState<string | null>(null);
  const [esProbe, setEsProbe] = useState<string>('');
  if (!s) return <ErrorBox error={error} />;
  const ns = s.networks[network];
  const edit = (e: unknown) => run(async () => setS(await send({ type: 'editNodes', network, edit: e as any })));
  const test = (url: string) => {
    setProbes((p) => ({ ...p, [url]: 'testing' }));
    void send<NodeProbe>({ type: 'testNode', network, url }).then((r) => setProbes((p) => ({ ...p, [url]: r })), (e) => setProbes((p) => ({ ...p, [url]: { url, ok: false, error: (e as Error).message } })));
  };
  const esVal = es ?? ns.es;
  return (
    <div className="panel" data-testid="nodes">
      <h2>网络节点({NETWORKS[network].label})</h2>
      <div className="muted small">当前连接:{ns.connected ?? '未连接'}。每次连接都会校验 chain_id。</div>
      <ul className="list">
        <li><label className="ob-check"><input type="radio" name="active" checked={ns.active === null} onChange={() => void edit({ op: 'setActive', url: null })} /> 自动(按列表顺序)</label></li>
        {ns.nodes.map((n) => {
          const pr = probes[n.url];
          return (
            <li key={n.url} data-testid="node-row" data-url={n.url}>
              <label className="ob-check"><input type="radio" name="active" checked={ns.active === n.url} onChange={() => void edit({ op: 'setActive', url: n.url })} /> {n.label ? `${n.label} · ` : ''}{n.url}{n.builtin ? '' : '(自定义)'}</label>
              <span className="small" data-testid="node-probe">
                {pr === 'testing' ? '测试中…' : pr ? (pr.ok ? `${pr.latencyMs} ms` : `✗ ${pr.error}`) : ''}
                <button className="link" onClick={() => test(n.url)}>测速</button>
                {!n.builtin && <button className="link" onClick={() => { const u = prompt('修改节点地址', n.url); if (u) void edit({ op: 'edit', url: n.url, newUrl: u }); }}>编辑</button>}
                {!n.builtin && <button className="link" data-testid="node-remove" onClick={() => void edit({ op: 'remove', url: n.url })}>删除</button>}
              </span>
            </li>
          );
        })}
      </ul>
      <div className="row">
        <button onClick={() => ns.nodes.forEach((n) => test(n.url))}>全部测速</button>
        <button onClick={() => { if (confirm('恢复默认节点列表?')) void edit({ op: 'reset' }); }}>恢复默认</button>
      </div>
      <Field label="添加自定义节点(wss://)">
        <div className="row"><input data-testid="node-new" value={newUrl} onChange={(e) => setNewUrl(e.target.value)} placeholder="wss://example.com/ws" /><button data-testid="node-add" onClick={() => void edit({ op: 'add', url: newUrl }).then(() => setNewUrl(''))}>添加</button></div>
      </Field>
      <h2>历史记录 Elasticsearch</h2>
      <Field label="ES 地址(https://,留空 = 只用节点 history API)">
        <div className="row">
          <input data-testid="es-url" value={esVal} onChange={(e) => setEs(e.target.value)} placeholder="https://es.bitshares.dev" />
          <button onClick={() => void run(async () => { const r: any = await send({ type: 'testEs', url: esVal }); setEsProbe(r.ok ? `可用,${r.latencyMs} ms,最新数据 ${r.latest ?? '-'} UTC` : `不可用:${r.error}`); })}>测试</button>
          <button data-testid="es-save" onClick={() => void edit({ op: 'setEs', url: esVal }).then(() => setEs(null))}>保存</button>
        </div>
      </Field>
      {esProbe ? <div className="muted small" data-testid="es-probe">{esProbe}</div> : null}
      <ErrorBox error={error} />
    </div>
  );
}
