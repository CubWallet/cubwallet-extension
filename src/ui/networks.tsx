import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, usePrefs } from './prefs';
import { Icon, PageHeader, Toggle } from './kit';
import { NETWORKS, NetworkId } from '../lib/networks';
import type { NodeProbe } from '../lib/chain';
import type { WalletState } from '../lib/messages';

type ProbeState = Record<string, NodeProbe | 'testing'>;

/** Node list of one network: active selection, latency test, custom wss nodes (add / edit / remove), reset. */
export function NodeList({ network, compact }: { network: NetworkId; compact?: boolean }) {
  const t = useT();
  const { settings, apply, reload } = usePrefs();
  const [probes, setProbes] = useState<ProbeState>({});
  const [newUrl, setNewUrl] = useState('');
  const [editing, setEditing] = useState<{ url: string; value: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const { error, run } = useAsync();
  useEffect(() => { if (!settings) void reload(); }, []);
  if (!settings) return <ErrorBox error={error} />;
  const ns = settings.networks[network];
  const edit = (e: unknown) => run(async () => { apply(await send({ type: 'editNodes', network, edit: e as never })); return true; });
  const test = (url: string) => {
    setProbes((p) => ({ ...p, [url]: 'testing' }));
    send<NodeProbe>({ type: 'testNode', network, url }).then(
      (r) => setProbes((p) => ({ ...p, [url]: r })),
      (e) => setProbes((p) => ({ ...p, [url]: { url, ok: false, error: (e as Error).message } as NodeProbe })),
    );
  };
  const nodes = compact ? ns.nodes.slice(0, 5) : ns.nodes;
  return (
    <div className="node-list" data-testid="nodes">
      <div className="small muted" data-testid="node-connected">{t('当前连接', 'Connected')}:{ns.connected ?? t('未连接', 'not connected')} · {t('每次连接都校验 chain_id', 'chain_id checked on every connect')}</div>
      <ul className="list">
        <li className={ns.active === null ? 'sel' : ''}>
          <label className="radio"><input type="radio" name={`active-${network}`} checked={ns.active === null} onChange={() => void edit({ op: 'setActive', url: null })} /> <span>{t('自动(按列表顺序故障切换)', 'Automatic (fail over in list order)')}</span></label>
        </li>
        {nodes.map((n) => {
          const pr = probes[n.url];
          return (
            <li key={n.url} data-testid="node-row" data-url={n.url} className={ns.active === n.url ? 'sel' : ''}>
              {editing?.url === n.url ? (
                <form className="row grow" onSubmit={(e) => { e.preventDefault(); void edit({ op: 'edit', url: n.url, newUrl: editing.value }).then(() => setEditing(null)); }}>
                  <input data-testid="node-edit-input" value={editing.value} onChange={(e) => setEditing({ url: n.url, value: e.target.value })} />
                  <button type="submit" className="small-btn">{t('保存', 'Save')}</button>
                  <button type="button" className="small-btn" onClick={() => setEditing(null)}>{t('取消', 'Cancel')}</button>
                </form>
              ) : (
                <>
                  <label className="radio grow"><input type="radio" name={`active-${network}`} checked={ns.active === n.url} onChange={() => void edit({ op: 'setActive', url: n.url })} />
                    <span className="node-url">{n.url}{n.builtin ? '' : <em className="tag">{t('自定义', 'custom')}</em>}</span></label>
                  <span className="node-actions">
                    <span className={`small probe ${pr && pr !== 'testing' ? (pr.ok ? (pr.latencyMs! < 400 ? 'good' : 'warn-t') : 'bad') : ''}`} data-testid="node-probe">
                      {pr === 'testing' ? '…' : pr ? (pr.ok ? `${pr.latencyMs} ms` : `✗ ${pr.error}`) : ''}
                    </span>
                    <button type="button" className="small-btn" data-testid="node-test" onClick={() => test(n.url)}>{t('测速', 'Ping')}</button>
                    {!n.builtin && <button type="button" className="small-btn" data-testid="node-edit" onClick={() => setEditing({ url: n.url, value: n.url })}>{t('编辑', 'Edit')}</button>}
                    {!n.builtin && <button type="button" className="small-btn danger" data-testid="node-remove" onClick={() => void edit({ op: 'remove', url: n.url })}>{t('删除', 'Delete')}</button>}
                  </span>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {compact && ns.nodes.length > nodes.length ? <div className="small muted">{t(`另有 ${ns.nodes.length - nodes.length} 个节点,可在「网络」中管理`, `${ns.nodes.length - nodes.length} more in Networks`)}</div> : null}
      <div className="row wrap">
        <button type="button" data-testid="node-test-all" onClick={() => nodes.forEach((n) => test(n.url))}>{t('全部测速', 'Ping all')}</button>
        {!compact && (confirmReset
          ? <button type="button" className="danger" data-testid="node-reset-confirm" onClick={() => void edit({ op: 'reset' }).then(() => setConfirmReset(false))}>{t('确认恢复默认节点', 'Confirm reset')}</button>
          : <button type="button" data-testid="node-reset" onClick={() => setConfirmReset(true)}>{t('恢复默认', 'Reset to defaults')}</button>)}
      </div>
      {!compact && (
        <form className="field" onSubmit={(e) => { e.preventDefault(); void edit({ op: 'add', url: newUrl }).then((r) => { if (r) setNewUrl(''); }); }}>
          <span className="field-label">{t('添加自定义节点', 'Add a custom node')}</span>
          <div className="row">
            <input data-testid="node-new" value={newUrl} onChange={(e) => setNewUrl(e.target.value)} placeholder="wss://example.com/ws" spellCheck={false} />
            <button type="submit" className="primary" data-testid="node-add" disabled={!newUrl}>{t('添加', 'Add')}</button>
          </div>
          <span className="hint">{t('只接受 wss://;连接时会校验 chain_id,不匹配的节点不会被使用。', 'wss:// only; the chain_id is verified, mismatching nodes are never used.')}</span>
        </form>
      )}
      <ErrorBox error={error} />
    </div>
  );
}

/** Network selector + manage nodes (MetaMask "Select network" / "Manage networks"). */
export function NetworksScreen({ state, onState, onBack, initialManage }: { state: WalletState; onState: (s: WalletState) => void; onBack: () => void; initialManage?: boolean }) {
  const t = useT();
  const { settings } = usePrefs();
  const [manage, setManage] = useState<NetworkId | null>(initialManage ? state.network : null);
  const { error, run } = useAsync();
  if (manage) {
    return (
      <div className="screen" data-testid="manage-nodes">
        <PageHeader title={t(`节点 · ${NETWORKS[manage].label}`, `Nodes · ${manage}`)} onBack={() => setManage(null)} />
        <div className="screen-body">
          <div className="small muted">chain_id {NETWORKS[manage].chainId.slice(0, 16)}…</div>
          <NodeList network={manage} />
        </div>
      </div>
    );
  }
  return (
    <div className="screen" data-testid="networks">
      <PageHeader title={t('选择网络', 'Select network')} onBack={onBack} />
      <div className="screen-body">
        <ul className="list">
          {Object.values(NETWORKS).map((n) => (
            <li key={n.id} data-testid="network-row" data-network={n.id} className={state.network === n.id ? 'sel' : ''}>
              <button type="button" className="row-btn grow" onClick={() => void run(async () => { onState(await send({ type: 'setNetwork', network: n.id })); onBack(); })}>
                <span className={`net-dot ${n.id}`} />
                <span className="grow left">{n.id === 'mainnet' ? t('BitShares 主网', 'BitShares Mainnet') : t('BitShares 测试网', 'BitShares Testnet')}
                  <span className="menu-sub">{n.coreSymbol} · {n.id}</span>
                  <span className="menu-sub network-node" data-testid={'network-node-' + n.id}>
                    {(() => {
                      const ns = settings?.networks[n.id];
                      const url = n.id === state.network
                        ? (state.node || ns?.connected || ns?.active || ns?.nodes[0]?.url)
                        : (ns?.connected || ns?.active || ns?.nodes[0]?.url);
                      return url || t('未连接', 'not connected');
                    })()}
                  </span>
                </span>
                {state.network === n.id ? <Icon name="check" /> : null}
              </button>
              <button type="button" className="small-btn" data-testid="network-manage" onClick={() => setManage(n.id)}>{t('节点', 'Nodes')}</button>
            </li>
          ))}
        </ul>
        <ErrorBox error={error} />
        <p className="small muted">{t('BitShares 只有主网和测试网两条链;可为每条链添加自定义 wss 节点。', 'BitShares has a mainnet and a testnet; you can add custom wss nodes to each.')}</p>
      </div>
    </div>
  );
}

export function EsSettings() {
  const t = useT();
  const { settings, apply } = usePrefs();
  const [val, setVal] = useState<string | null>(null);
  const [probe, setProbe] = useState<string>('');
  const { busy, error, run } = useAsync();
  if (!settings) return null;
  const cur = settings.networks.mainnet.es;
  const v = val ?? cur;
  const save = (url: string) => run(async () => { apply(await send({ type: 'editNodes', network: 'mainnet', edit: { op: 'setEs', url } })); setVal(null); });
  return (
    <div className="es-settings" data-testid="es-settings">
      <div className="setting-row">
        <div><b>{t('用 Elasticsearch 查询账户历史', 'Use Elasticsearch for account history')}</b>
          <div className="small muted">{t('ES 失败时自动改用节点 history API。', 'Falls back to the node history API when ES fails.')}</div></div>
        <Toggle label="ES" testid="es-toggle" checked={!!cur} onChange={(on) => void save(on ? 'https://es.bitshares.dev' : '')} />
      </div>
      <label className="field">
        <span className="field-label">{t('ES 地址(主网)', 'ES endpoint (mainnet)')}</span>
        <div className="row">
          <input data-testid="es-url" value={v} onChange={(e) => setVal(e.target.value)} placeholder="https://es.bitshares.dev" spellCheck={false} />
        </div>
        <span className="hint">{t('只读匿名查询 /bitshares-*/_search;只接受 https://,不能包含用户名密码。', 'Anonymous read-only /bitshares-*/_search; https:// only, no credentials.')}</span>
      </label>
      <div className="row wrap">
        <button type="button" data-testid="es-test" disabled={busy || !v} onClick={() => void run(async () => {
          const r: any = await send({ type: 'testEs', url: v });
          setProbe(r.ok ? t(`可用 · ${r.latencyMs} ms · 最新数据 ${r.latest ?? '-'} UTC`, `OK · ${r.latencyMs} ms · latest ${r.latest ?? '-'} UTC`) : t(`不可用:${r.error}`, `Unavailable: ${r.error}`));
        })}>{t('测试', 'Test')}</button>
        <button type="button" className="primary" data-testid="es-save" disabled={busy || v === cur} onClick={() => void save(v)}>{t('保存', 'Save')}</button>
        <button type="button" onClick={() => void save('https://es.bitshares.dev')}>{t('恢复默认', 'Default')}</button>
      </div>
      {probe ? <div className="small muted" data-testid="es-probe">{probe}</div> : null}
      <ErrorBox error={error} />
    </div>
  );
}
