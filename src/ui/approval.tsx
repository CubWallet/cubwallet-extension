import '../lib/hardening';
import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { send, useAsync, ErrorBox, Field } from './common';
import type { ApprovalView, SwapCheck, WalletState } from '../lib/messages';
import { formatAmount } from '../lib/amount';
import { deserializeTransaction } from '../lib/ops';
import { describeTransaction, OpView, RISK_LABEL } from '../lib/describe';
import { hexToBytes } from '../lib/bytes';
import { NETWORKS } from '../lib/networks';

const id = new URLSearchParams(location.search).get('id') ?? '';
// follow the wallet theme preference (light / dark / system)
void send<{ preferences: { theme: string } }>({ type: 'getSettings' }).then((s) => {
  const th = s.preferences.theme;
  document.documentElement.dataset.theme = th === 'dark' || (th === 'system' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
}, () => {});

function App() {
  const [view, setView] = useState<ApprovalView | null>(null);
  const [state, setState] = useState<WalletState | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const { busy, error, run } = useAsync();
  const load = async () => {
    setState(await send({ type: 'getState' }));
    setView(await send({ type: 'getApproval', id }));
  };
  useEffect(() => {
    void run(load);
    // keep the service worker alive while the user is deciding
    const t = setInterval(() => void send({ type: 'ping' }).catch(() => {}), 20_000);
    return () => clearInterval(t);
  }, []);

  if (done) return <div className="page"><h1>完成</h1><div className="ok" data-testid="done">{done}</div><button onClick={() => window.close()}>关闭</button></div>;
  if (error && !view) return <div className="page"><ErrorBox error={error} /><button onClick={() => window.close()}>关闭</button></div>;
  if (!view || !state) return <div className="center">加载中…</div>;
  if (!state.unlocked) return <UnlockInline onDone={() => void run(load)} origin={view.origin} />;

  const reject = () => run(async () => { await send({ type: 'resolveApproval', id, approved: false }); window.close(); });
  return (
    <div className="page">
      <div className="origin-box">
        <div className="muted small">请求来源</div>
        <div className="origin" data-testid="origin">{view.origin === 'internal:popup' ? '本钱包(你发起的转账)' : view.origin}</div>
        <div className="muted small">{NETWORKS[view.network].label} · chain {view.chainId.slice(0, 12)}…</div>
      </div>
      {view.kind === 'connect' ? (
        <Connect view={view} busy={busy} onApprove={(ids) => run(async () => {
          await send({ type: 'resolveApproval', id, approved: true, accountIds: ids });
          setDone('已授权连接');
          setTimeout(() => window.close(), 1200);
        })} onReject={reject} />
      ) : (
        <Sign view={view} busy={busy} onApprove={() => run(async () => {
          const r = await send<{ txid: string; broadcasted: boolean }>({ type: 'resolveApproval', id, approved: true });
          setDone(r.broadcasted ? `交易已广播,txid: ${r.txid}` : `已签名(未广播),txid: ${r.txid}`);
        })} onReject={reject} />
      )}
      <ErrorBox error={error} />
    </div>
  );
}

function UnlockInline({ onDone, origin }: { onDone: () => void; origin: string }) {
  const [pw, setPw] = useState('');
  const { busy, error, run } = useAsync();
  return (
    <form className="page" onSubmit={(e) => { e.preventDefault(); void run(async () => { await send({ type: 'unlock', password: pw }); onDone(); }); }}>
      <h1>解锁以继续</h1>
      <p className="muted">{origin} 发起了一个请求。请先解锁钱包。</p>
      <Field label="钱包密码"><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus /></Field>
      <ErrorBox error={error} />
      <button className="primary" disabled={busy} type="submit">解锁</button>
    </form>
  );
}

function Connect({ view, busy, onApprove, onReject }: { view: ApprovalView; busy: boolean; onApprove: (ids: string[]) => void; onReject: () => void }) {
  const cands = view.candidates ?? [];
  const [sel, setSel] = useState<string[]>(cands.slice(0, 1).map((c) => c.id));
  return (
    <>
      <h1>连接请求</h1>
      <p>该站点请求查看以下账户的账户名和 ID,并可向你<b>请求</b>签名(每次签名仍需你确认)。</p>
      {cands.length === 0 ? <div className="error">当前网络没有账户</div> : null}
      <ul className="list">
        {cands.map((c) => (
          <li key={c.id}>
            <label>
              <input type="checkbox" checked={sel.includes(c.id)} onChange={(e) => setSel(e.target.checked ? [...sel, c.id] : sel.filter((x) => x !== c.id))} />
              {' '}{c.name} <span className="muted small">{c.id}{c.watchOnly ? ' 观察' : ''}</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="row">
        <button onClick={onReject}>拒绝</button>
        <button className="primary" data-testid="approve" disabled={busy || sel.length === 0} onClick={() => onApprove(sel)}>连接</button>
      </div>
    </>
  );
}

function Sign({ view, busy, onApprove, onReject }: { view: ApprovalView; busy: boolean; onApprove: () => void; onReject: () => void }) {
  const [ack, setAck] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  // Decode the exact bytes that will be signed; nothing here comes from the dApp's JSON.
  const decoded = useMemo(() => {
    try {
      const tx = deserializeTransaction(hexToBytes(view.txHex ?? ''), view.prefix);
      const desc = describeTransaction(tx, {
        accounts: view.accounts ?? {}, assets: view.assets ?? {},
        myAccounts: view.myAccounts ?? (view.signers ?? []).map((s) => s.accountId), memos: view.memos ?? {},
        proposals: (view.proposals ?? {}) as any,
      });
      return { tx, desc, err: null as string | null };
    } catch (e) {
      return { tx: null, desc: null, err: (e as Error).message };
    }
  }, [view]);
  if (decoded.err || !decoded.tx || !decoded.desc) return <div className="error">无法解析待签名数据,已拒绝:{decoded.err}<button onClick={onReject}>拒绝</button></div>;
  const { tx, desc } = decoded;
  const high = desc.risk === 'high';
  const weightProblems = (view.signers ?? []).filter((s) => !s.enoughWeight);
  return (
    <>
      <h1>{view.broadcast ? '签名并广播交易' : '签名交易(不广播)'}</h1>
      <div className={`risk risk-${desc.risk}`} data-testid="risk">
        风险等级:{RISK_LABEL[desc.risk]}
      </div>
      {desc.ops.map((op) => (
        <React.Fragment key={op.path}>
          <OpCard op={op} />
          {(view.swaps ?? []).filter((w) => w.path === op.path).map((w) => <SwapBox key={w.path} check={w} view={view} />)}
        </React.Fragment>
      ))}
      {(view.keys ?? []).filter((k) => !k.have).map((k) => (
        <div className="warn" key={k.pub}>本钱包没有公钥 {k.pub} 对应的私钥,签名会失败。</div>
      ))}
      {weightProblems.map((s) => (
        <div className="warn" key={s.accountId + s.role}>账户 {s.accountId} 的 {s.role} 权限:本钱包的密钥权重不足阈值,签名可能不足以通过链上验证(多签)。</div>
      ))}
      <div className="muted small">过期时间(UTC):{tx.expiration} · ref_block {tx.ref_block_num}/{tx.ref_block_prefix}</div>
      <button className="link" onClick={() => setShowRaw(!showRaw)}>{showRaw ? '隐藏' : '查看'}原始数据</button>
      {showRaw ? <pre className="raw">{JSON.stringify(tx, null, 2)}{'\n\nhex: '}{view.txHex}</pre> : null}
      {high ? (
        <label className="ack"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} data-testid="ack" /> 我已逐项核对,了解此高风险操作的后果</label>
      ) : null}
      <div className="row">
        <button onClick={onReject} data-testid="reject">拒绝</button>
        <button className="primary" data-testid="approve" disabled={busy || (high && !ack)} onClick={onApprove}>{view.broadcast ? '签名并广播' : '签名'}</button>
      </div>
    </>
  );
}

function SwapBox({ check, view }: { check: SwapCheck; view: ApprovalView }) {
  const a = (id: string) => view.assets?.[id];
  const fmt = (amt: string | number, id: string) => `${formatAmount(String(amt), a(id)?.precision ?? 0)} ${a(id)?.symbol ?? id}`;
  const p = check.pool;
  if (!p) return <div className="warn" data-testid="swap-check">流动池检查失败:{check.error}</div>;
  const outId = (() => {
    try {
      const tx = deserializeTransaction(hexToBytes(view.txHex ?? ''), view.prefix);
      return String((tx.operations[Number(check.path)]?.[1] as any)?.min_to_receive?.asset_id ?? '');
    } catch { return ''; }
  })();
  return (
    <div className="swap-check" data-testid="swap-check">
      <div className="op-title">流动池 {p.id}(链上当前状态)</div>
      <table><tbody>
        <tr><th>交易对</th><td>{a(p.asset_a)?.symbol ?? p.asset_a} / {a(p.asset_b)?.symbol ?? p.asset_b}</td></tr>
        <tr><th>份额资产</th><td>{a(p.share_asset)?.symbol ?? p.share_asset} ({p.share_asset})</td></tr>
        <tr><th>池内余额</th><td>{fmt(p.balance_a, p.asset_a)}<br />{fmt(p.balance_b, p.asset_b)}</td></tr>
        <tr><th>池手续费</th><td>兑换 {p.taker_fee_percent / 100}% · 撤出 {p.withdrawal_fee_percent / 100}%</td></tr>
        <tr><th>预计得到</th><td data-testid="swap-expected">{check.expectedReceive ? fmt(check.expectedReceive, outId) : `无法计算:${check.error}`}</td></tr>
        <tr><th>最低接收</th><td data-testid="swap-min"><b>{fmt(check.minToReceive, outId)}</b></td></tr>
        {check.priceImpactBps !== undefined ? <tr><th>价格影响</th><td>{(check.priceImpactBps / 100).toFixed(2)}%</td></tr> : null}
      </tbody></table>
      {check.enough === false ? <div className="warn">按当前池子状态,可得数量已低于最低接收,节点会拒绝这笔交易(不会成交)。</div> : null}
      <div className="muted small">实际成交以上链时的池子状态为准;低于“最低接收”时交易失败。</div>
    </div>
  );
}

function OpCard({ op, nested = false }: { op: OpView; nested?: boolean }) {
  return (
    <div className={`op op-${op.risk}${nested ? ' nested' : ''}`} data-testid={nested ? 'nested-op' : 'op'} data-op={op.name}>
      <div className="op-title">#{op.path.split('/').map((x) => (x.startsWith('p') ? Number(x.slice(1)) + 1 : Number(x) + 1)).join('.')} {op.label} <span className="muted small">{op.name}</span> <span className={`badge risk-${op.risk}`}>{RISK_LABEL[op.risk]}</span></div>
      <div className="summary" data-testid="summary">{op.summary}</div>
      <table><tbody>{op.rows.map(([k, v], i) => <tr key={k + i}><th>{k}</th><td>{v}</td></tr>)}</tbody></table>
      {op.warnings.map((w, i) => <div className="warn" key={w + i}>{w}</div>)}
      {op.nested ? (
        <div className="nested-box" data-testid="nested">
          <div className="muted small">{op.nestedTitle}</div>
          {op.nested.map((n) => <OpCard op={n} nested key={n.path} />)}
        </div>
      ) : null}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
