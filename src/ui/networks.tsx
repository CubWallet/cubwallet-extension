import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, usePrefs } from './prefs';
import { HelpTip, Icon, PageHeader, Toggle } from './kit';
import { localizeError } from '../lib/error-en';
import { NETWORKS, networkTitle, NetworkId } from '../lib/networks';
import { DEFAULT_ES } from '../lib/settings';
import { formatProposalExpiration } from '../lib/proposal-wrap';
import type { NodeProbe } from '../lib/chain';
import type { WalletState } from '../lib/messages';

type ProbeState = Record<string, NodeProbe | 'testing'>;

/** Node list of one network: active selection, latency test, custom nodes (add / edit / remove), reset. */
export function NodeList({ network, compact }: { network: NetworkId; compact?: boolean }) {
  const t = useT();
  const { settings, apply, reload, lang } = usePrefs();
  const [probes, setProbes] = useState<ProbeState>({});
  const [newUrl, setNewUrl] = useState('');
  const [editing, setEditing] = useState<{ url: string; value: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const { error, run } = useAsync();
  useEffect(() => { if (!settings) void reload(); }, []);
  useEffect(() => {
    const list = settings?.networks[network]?.nodes;
    if (!list) return;
    const urls = (compact ? list.slice(0, 5) : list).map((n) => n.url);
    for (const url of urls) {
      setProbes((p) => ({ ...p, [url]: 'testing' }));
      send<NodeProbe>({ type: 'testNode', network, url }).then(
        (r) => setProbes((p) => ({ ...p, [url]: r })),
        (e) => setProbes((p) => ({ ...p, [url]: { url, ok: false, error: (e as Error).message } })),
      );
    }
  }, [network, compact, settings?.networks[network]?.nodes.map((n) => n.url).join('|')]);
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
      <div className="small muted" data-testid="node-connected">{t('当前连接：', 'Connected: ')}{ns.connected ?? t('未连接', 'not connected')} · {t('每次连接都校验链标识', 'Chain id checked on every connect')}</div>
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
                      {pr === 'testing' ? '…' : pr ? (pr.ok ? `${pr.latencyMs} ms` : `✗ ${localizeError(pr.error ?? '', lang)}`) : ''}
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
            <input data-testid="node-new" value={newUrl} onChange={(e) => setNewUrl(e.target.value)} placeholder="wss://example.com/ws 或 ws://192.168.1.10:8090" spellCheck={false} />
            <button type="submit" className="primary" data-testid="node-add" disabled={!newUrl}>{t('添加', 'Add')}</button>
          </div>
          <span className="hint page-title-row">{t('节点地址规则', 'Node URL rules')}<HelpTip text={t('公共节点须为 wss://;本机和局域网可用 ws://;本机还可用 http://(localhost / 127.0.0.1)。连接时会校验链标识,不匹配的节点不会被使用。', 'Public nodes must be wss://; this machine and the LAN may use ws://; this machine may also use http:// (localhost / 127.0.0.1). The chain id is verified, mismatching nodes are never used.')} /></span>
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
  const [pings, setPings] = useState<Record<string, NodeProbe | 'testing'>>({});
  const { error, run } = useAsync();
  const currentUrl = (id: NetworkId) => {
    const ns = settings?.networks[id];
    return id === state.network
      ? (state.node || ns?.connected || ns?.active || ns?.nodes[0]?.url)
      : (ns?.connected || ns?.active || ns?.nodes[0]?.url);
  };
  useEffect(() => {
    if (!settings) return;
    for (const n of Object.values(NETWORKS)) {
      const url = currentUrl(n.id);
      if (!url) continue;
      setPings((p) => (p[url] ? p : { ...p, [url]: 'testing' }));
      send<NodeProbe>({ type: 'testNode', network: n.id, url }).then(
        (r) => setPings((p) => ({ ...p, [url]: r })),
        (e) => setPings((p) => ({ ...p, [url]: { url, ok: false, error: (e as Error).message } })),
      );
    }
  }, [settings, state.network, state.node]);
  if (manage) {
    return (
      <div className="screen" data-testid="manage-nodes">
        <PageHeader title={t(`节点 · ${networkTitle(manage, 'zh')}`, `Nodes · ${networkTitle(manage, 'en')}`)} onBack={() => setManage(null)} />
        <div className="screen-body">
          <div className="small muted">{t('链标识', 'Chain id')} {NETWORKS[manage].chainId.slice(0, 16)}…</div>
          <NodeList network={manage} />
        </div>
      </div>
    );
  }
  return (
    <div className="screen" data-testid="networks">
      <PageHeader title={t('选择网络', 'Select network')} hint={t('BitShares 只有主网和测试网两条链;可为每条链添加自定义节点,包括本机和局域网 RPC。', 'BitShares has a mainnet and a testnet; you can add custom nodes to each, including a local or LAN RPC.')} onBack={onBack} />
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
                      const url = currentUrl(n.id);
                      return url || t('未连接', 'not connected');
                    })()}
                  </span>
                  <span className="menu-sub network-ping" data-testid={'network-ping-' + n.id}>
                    {(() => {
                      const url = currentUrl(n.id);
                      const pr = url ? pings[url] : undefined;
                      if (!url) return '';
                      if (!pr || pr === 'testing') return t('测速中…', 'Pinging…');
                      const detail = pr.error ? localizeError(pr.error, 'en') : '';
                      return pr.ok ? `${pr.latencyMs} ms` : t(`不可达${pr.error ? ' · ' + pr.error : ''}`, `Unreachable${detail ? ' · ' + detail : ''}`);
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
      </div>
    </div>
  );
}


export function EsSettings({ network }: { network?: NetworkId } = {}) {
  const t = useT();
  const ids: NetworkId[] = network ? [network] : ['mainnet', 'testnet'];
  return (
    <div className="es-settings-wrap">
      {ids.map((id) => <EsNetworkSettings key={id} network={id} />)}
    </div>
  );
}

function EsNetworkSettings({ network }: { network: NetworkId }) {
  const t = useT();
  const { settings, apply } = usePrefs();
  const [val, setVal] = useState<string | null>(null);
  const [probe, setProbe] = useState<string>('');
  const { busy, error, run } = useAsync();
  if (!settings) return null;
  const cur = settings.networks[network].es;
  const v = val ?? cur;
  const fallback = DEFAULT_ES[network] || '';
  const save = (url: string) => run(async () => { apply(await send({ type: 'editNodes', network, edit: { op: 'setEs', url } })); setVal(null); });
  const label = network === 'mainnet' ? t('主网', 'Mainnet') : t('测试网', 'Testnet');
  return (
    <div className="es-settings" data-testid={network === 'mainnet' ? 'es-settings' : 'es-settings-' + network}>
      <div className="setting-row">
        <div><b className="page-title-row">{t(`用 Elasticsearch 查询${label}账户历史`, `Use Elasticsearch for ${label} account history`)}<HelpTip text={t('ES 失败时自动改用节点 history API。测试网若未配置公共 ES,将只用节点历史接口。', 'Falls back to the node history API when ES fails. If no public testnet ES is configured, only the node history API is used.')} /></b></div>
        <Toggle label="ES" testid={network === 'mainnet' ? 'es-toggle' : 'es-toggle-' + network} checked={!!cur} onChange={(on) => void save(on ? (fallback || v || '') : '')} />
      </div>
      <label className="field">
        <span className="field-label">{t(`ES 地址(${label})`, `ES endpoint (${label})`)}</span>
        <div className="row">
          <input data-testid={network === 'mainnet' ? 'es-url' : 'es-url-' + network} value={v} onChange={(e) => setVal(e.target.value)} placeholder={fallback || 'https://'} spellCheck={false} />
        </div>
        <span className="hint page-title-row">{t('地址要求', 'Endpoint rules')}<HelpTip text={t('只读匿名查询 /bitshares-*/_search;只接受 https://,不能包含用户名密码。', 'Anonymous read-only /bitshares-*/_search; https:// only, no credentials.')} /></span>
      </label>
      <div className="row wrap">
        <button type="button" data-testid={network === 'mainnet' ? 'es-test' : 'es-test-' + network} disabled={busy || !v} onClick={() => void run(async () => {
          const r: any = await send({ type: 'testEs', url: v });
          const latest = r.latest ? formatProposalExpiration(String(r.latest)).local : '-';
          setProbe(r.ok ? t(`可用 · ${r.latencyMs} ms · 最新数据 ${latest}`, `OK · ${r.latencyMs} ms · latest ${latest}`) : t(`不可用:${r.error ?? ''}`, `Unavailable: ${localizeError(String(r.error ?? ''), 'en')}`));
        })}>{t('测试', 'Test')}</button>
        <button type="button" className="primary" data-testid={network === 'mainnet' ? 'es-save' : 'es-save-' + network} disabled={busy || v === cur} onClick={() => void save(v)}>{t('保存', 'Save')}</button>
        {fallback ? <button type="button" onClick={() => void save(fallback)}>{t('恢复默认', 'Default')}</button> : null}
      </div>
      {probe ? <div className="small muted" data-testid={network === 'mainnet' ? 'es-probe' : 'es-probe-' + network}>{probe}</div> : null}
      <ErrorBox error={error} />
    </div>
  );
}
