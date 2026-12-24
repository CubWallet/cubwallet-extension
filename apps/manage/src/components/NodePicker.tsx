import React, { useEffect, useState } from 'react';
import { autoProbeNodes, httpsPageBlocksPlainWs, HTTPS_PLAIN_WS_HINT, normalizeManageNodeUrl, shortNodeLabel } from '../lib/node-pref';
import type { NodeProbe } from '../lib/chain';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';

export function NodePanel({ onPicked }: { onPicked?: () => void }) {
  const t = useT();
  const s = useSession();
  const [probing, setProbing] = useState(false);
  const [rows, setRows] = useState<NodeProbe[]>([]);
  const [custom, setCustom] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const refreshProbe = () => {
    setProbing(true);
    void s.probeNodes().then(setRows, () => setRows([])).finally(() => setProbing(false));
  };

  useEffect(() => {
    refreshProbe();
  }, [s.network]);

  const pick = async (url: string | null) => {
    setErr(null);
    await s.switchNode(url);
    onPicked?.();
  };

  return (
    <div className="node-panel-body" data-testid="node-panel">
      <div className="page-head">
        <b>{t('节点', 'Node')}</b>
        <button type="button" className="ghost" data-testid="node-probe" onClick={refreshProbe} disabled={probing}>
          {probing ? t('测速中…', 'Testing…') : t('重新测速', 'Retest')}
        </button>
      </div>
      <button type="button" className={`pick-row ${!s.pinnedNode ? 'on' : ''}`} data-testid="node-auto" onClick={() => void pick(null)}>
        <div>
          <div className="row-title">{t('自动选择最快节点', 'Auto select fastest node')}</div>
          <div className="row-sub">{t('并发测速后使用当前网络延迟最低的节点', 'Race the nodes on this network and keep the lowest latency')}</div>
        </div>
      </button>
      <div className="picker" data-testid="node-list">
        {(rows.length ? rows : autoProbeNodes(s.network).map((url) => ({ url, latencyMs: null, ok: false }))).map((row) => (
          <button key={row.url} type="button" className={`pick-row ${s.node === row.url ? 'on' : ''}`} data-testid="node-row" onClick={() => void pick(row.url)}>
            <div>
              <div className="row-title">{shortNodeLabel(row.url)}</div>
              <div className="row-sub">{row.url}</div>
            </div>
            <span className="muted" data-testid="node-row-latency">{row.ok && row.latencyMs != null ? `${row.latencyMs} ms` : (probing ? '…' : t('不可达', 'Unreachable'))}</span>
          </button>
        ))}
      </div>
      <form className="node-custom" onSubmit={(e) => {
        e.preventDefault();
        try {
          const url = normalizeManageNodeUrl(custom);
          if (httpsPageBlocksPlainWs(url)) {
            setErr(t(HTTPS_PLAIN_WS_HINT, 'This HTTPS page cannot open a non-local plaintext ws:// node. Use the extension manage page, wss://, or a local port forward.'));
            return;
          }
          setErr(null);
          void pick(url);
        } catch (ex) {
          setErr((ex as Error).message);
        }
      }}>
        <input data-testid="node-custom-input" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="wss://example.com/ws 或 ws://192.168.1.10:8090" />
        <button type="submit" className="primary" data-testid="node-custom-save">{t('使用自定义节点', 'Use custom node')}</button>
      </form>
      {err ? <div className="small bad">{err}</div> : null}
    </div>
  );
}

export function NodePicker() {
  const t = useT();
  const s = useSession();
  const [open, setOpen] = useState(false);
  const label = s.node ? shortNodeLabel(s.node) : t('连接节点', 'Connecting');
  const latency = s.nodeLatencyMs != null ? `${s.nodeLatencyMs} ms` : (s.chainReady ? '' : t('未连接', 'Offline'));

  return (
    <div className="node-picker">
      <button type="button" className="capsule node-capsule" data-testid="node-picker-btn" onClick={() => setOpen((v) => !v)} title={s.node || t('选择节点', 'Choose node')}>
        <span className={`live-dot ${s.chainReady ? 'on' : ''}`} aria-hidden="true" />
        <span data-testid="node-current">{label}</span>
        {latency ? <span className="muted node-latency" data-testid="node-latency">{latency}</span> : null}
      </button>
      {open ? (
        <div className="node-panel">
          <NodePanel onPicked={() => setOpen(false)} />
        </div>
      ) : null}
    </div>
  );
}
