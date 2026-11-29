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
import { PrefsProvider, usePrefs, useT } from './prefs';

const id = new URLSearchParams(location.search).get('id') ?? '';
const RISK_LABEL_EN: Record<string, string> = { normal: 'Normal', caution: 'Caution', high: 'High' };

function App() {
  const t = useT();
  const { lang } = usePrefs();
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
    const timer = setInterval(() => void send({ type: 'ping' }).catch(() => {}), 20_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    document.title = t('BTS Wallet - 确认', 'BTS Wallet - Confirm');
  }, [lang, t]);

  if (done) return <div className="page"><h1>{t('完成', 'Done')}</h1><div className="ok" data-testid="done">{done}</div><button onClick={() => window.close()}>{t('关闭', 'Close')}</button></div>;
  if (error && !view) return <div className="page"><ErrorBox error={error} /><button onClick={() => window.close()}>{t('关闭', 'Close')}</button></div>;
  if (!view || !state) return <div className="center">{t('加载中…', 'Loading…')}</div>;
  if (!state.unlocked) return <UnlockInline onDone={() => void run(load)} origin={view.origin} />;

  const reject = () => run(async () => { await send({ type: 'resolveApproval', id, approved: false }); window.close(); });
  return (
    <div className="page">
      <div className="origin-box">
        <div className="muted small">{t('请求来源', 'Request origin')}</div>
        <div className="origin" data-testid="origin">{view.origin === 'internal:popup' ? t('本钱包(你发起的转账)', 'This wallet (a transfer you started)') : view.origin}</div>
        <div className="muted small">{NETWORKS[view.network].label} · chain {view.chainId.slice(0, 12)}…</div>
      </div>
      {view.kind === 'connect' ? (
        <Connect view={view} busy={busy} onApprove={(ids) => run(async () => {
          await send({ type: 'resolveApproval', id, approved: true, accountIds: ids });
          setDone(t('已授权连接', 'Connected'));
          setTimeout(() => window.close(), 1200);
        })} onReject={reject} />
      ) : (
        <Sign view={view} busy={busy} onApprove={(extra) => run(async () => {
          const r = await send<{ txid: string; broadcasted: boolean }>({ type: 'resolveApproval', id, approved: true, ownerPassword: extra?.ownerPassword, confirmName: extra?.confirmName });
          setDone(r.broadcasted
            ? t(`交易已广播,txid: ${r.txid}`, `Broadcasted, txid: ${r.txid}`)
            : t(`已签名(未广播),txid: ${r.txid}`, `Signed (not broadcast), txid: ${r.txid}`));
        })} onReject={reject} />
      )}
      <ErrorBox error={error} />
    </div>
  );
}

function UnlockInline({ onDone, origin }: { onDone: () => void; origin: string }) {
  const t = useT();
  const [pw, setPw] = useState('');
  const { busy, error, run } = useAsync();
  return (
    <form className="page" data-testid="unlock-inline" onSubmit={(e) => { e.preventDefault(); void run(async () => { await send({ type: 'unlock', password: pw }); onDone(); }); }}>
      <h1>{t('解锁以继续', 'Unlock to continue')}</h1>
      <p className="muted">{t(`${origin} 发起了一个请求。请先解锁钱包。`, `${origin} sent a request. Unlock the wallet first.`)}</p>
      <Field label={t('钱包密码', 'Wallet password')}><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus /></Field>
      <ErrorBox error={error} />
      <button className="primary" disabled={busy} type="submit">{t('解锁', 'Unlock')}</button>
    </form>
  );
}

function Connect({ view, busy, onApprove, onReject }: { view: ApprovalView; busy: boolean; onApprove: (ids: string[]) => void; onReject: () => void }) {
  const t = useT();
  const cands = view.candidates ?? [];
  const [sel, setSel] = useState<string[]>(cands.slice(0, 1).map((c) => c.id));
  return (
    <>
      <h1>{t('连接请求', 'Connection request')}</h1>
      <p>{t('该站点请求查看以下账户的账户名和 ID,并可向你', 'This site wants to see the account names and IDs below, and may ')}<b>{t('请求', 'request')}</b>{t('签名(每次签名仍需你确认)。', ' signatures (each one still needs your confirmation).')}</p>
      {cands.length === 0 ? <div className="error">{t('当前网络没有账户', 'No accounts on this network')}</div> : null}
      <ul className="list">
        {cands.map((c) => (
          <li key={c.id}>
            <label>
              <input type="checkbox" checked={sel.includes(c.id)} onChange={(e) => setSel(e.target.checked ? [...sel, c.id] : sel.filter((x) => x !== c.id))} />
              {' '}{c.name} <span className="muted small">{c.id}{c.watchOnly ? t(' 观察', ' watch-only') : ''}</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="row">
        <button onClick={onReject} data-testid="reject">{t('拒绝', 'Reject')}</button>
        <button className="primary" data-testid="approve" disabled={busy || sel.length === 0} onClick={() => onApprove(sel)}>{t('连接', 'Connect')}</button>
      </div>
    </>
  );
}

function Sign({ view, busy, onApprove, onReject }: { view: ApprovalView; busy: boolean; onApprove: (extra?: { ownerPassword?: string; confirmName?: string }) => void; onReject: () => void }) {
  const t = useT();
  const { lang } = usePrefs();
  const [typed, setTyped] = useState('');
  const [ownerPw, setOwnerPw] = useState('');
  const [showRaw, setShowRaw] = useState(false);
  const decoded = useMemo(() => {
    try {
      const tx = deserializeTransaction(hexToBytes(view.txHex ?? ''), view.prefix);
      const desc = describeTransaction(tx, {
        accounts: view.accounts ?? {}, assets: view.assets ?? {},
        myAccounts: view.myAccounts ?? (view.signers ?? []).map((s) => s.accountId), memos: view.memos ?? {},
        proposals: (view.proposals ?? {}) as any,
        lang,
      });
      return { tx, desc, err: null as string | null };
    } catch (e) {
      return { tx: null, desc: null, err: (e as Error).message };
    }
  }, [view, lang]);
  if (decoded.err || !decoded.tx || !decoded.desc) return <div className="error">{t('无法解析待签名数据,已拒绝:', 'Could not parse the data to be signed; rejected:')}{decoded.err}<button onClick={onReject}>{t('拒绝', 'Reject')}</button></div>;
  const { tx, desc } = decoded;
  const sim = view.simulation;
  const high = !!(sim?.highRisk || desc.risk === 'high' || view.requiresOwner);
  const confirmName = sim?.confirmName || (view.ownerAccounts?.[0] && (view.accounts?.[view.ownerAccounts[0]] || view.ownerAccounts[0])) || (view.signers?.[0] && (view.accounts?.[view.signers[0].accountId] || view.signers[0].accountId)) || '';
  const nameOk = typed.trim().toLowerCase() === confirmName.trim().toLowerCase();
  const acked = !high || (nameOk && (!view.requiresOwner || !!ownerPw));
  const riskWord = lang === 'en' ? (RISK_LABEL_EN[desc.risk] ?? desc.risk) : RISK_LABEL[desc.risk];
  const weightProblems = (view.signers ?? []).filter((s) => !s.enoughWeight);
  const summary = lang === 'en' ? (sim?.summaryEn ?? '') : (sim?.summaryZh ?? '');

  const details = (
    <>
      {summary ? (
        <div className="sim-preview" data-testid="sim-preview">
          <div className="sim-title">{t('余额变化预览', 'Balance-change preview')}</div>
          <div className="sim-body">{summary}</div>
        </div>
      ) : null}
      {desc.ops.map((op) => (
        <React.Fragment key={op.path}>
          <OpCard op={op} lang={lang} />
          {(view.swaps ?? []).filter((w) => w.path === op.path).map((w) => <SwapBox key={w.path} check={w} view={view} />)}
        </React.Fragment>
      ))}
      {(view.keys ?? []).filter((k) => !k.have).map((k) => (
        <div className="warn" key={k.pub}>{t(`本钱包没有公钥 ${k.pub} 对应的私钥,签名会失败。`, `This wallet does not have the private key for ${k.pub}; signing will fail.`)}</div>
      ))}
      {weightProblems.map((s) => (
        <div className="warn" key={s.accountId + s.role}>{t(`账户 ${s.accountId} 的 ${s.role} 权限:本钱包的密钥权重不足阈值,签名可能不足以通过链上验证(多签)。`, `Account ${s.accountId} ${s.role}: keys in this wallet do not meet the weight threshold (multisig).`)}</div>
      ))}
      <div className="muted small">{t('过期时间(UTC):', 'Expiration (UTC):')}{tx.expiration} · ref_block {tx.ref_block_num}/{tx.ref_block_prefix}</div>
      <button className="link" type="button" onClick={() => setShowRaw(!showRaw)}>{showRaw ? t('隐藏原始数据', 'Hide raw data') : t('查看原始数据', 'View raw data')}</button>
      {showRaw ? <pre className="raw">{JSON.stringify(tx, null, 2)}{'\n\nhex: '}{view.txHex}</pre> : null}
    </>
  );

  if (high && !acked) {
    return (
      <div className="risk-wall" data-testid="risk-wall">
        <h1>{t('高风险操作', 'High-risk operation')}</h1>
        <div className={`risk risk-high`} data-testid="risk">{t('风险等级', 'Risk')}:{riskWord}</div>
        <ul className="risk-reasons">
          {(sim?.highRiskReasons ?? []).map((r) => <li key={r.zh}>{lang === 'en' ? r.en : r.zh}</li>)}
        </ul>
        {desc.ops.map((op) => (
          <div key={op.path} className="risk-wall-op">
            <div className="summary" data-testid="summary">{op.summary}</div>
            {op.warnings.map((w, i) => <div className="warn" key={w + i}>{w}</div>)}
          </div>
        ))}
        {view.requiresOwner ? <p className="risk-type-hint" data-testid="owner-needed">{t('此交易需要 owner 私钥。owner 密钥单独加密存储,不会在普通解锁时解密。请输入账户名并重新输入钱包密码;签名后密钥会立即从内存清除。', 'This transaction needs the owner private key. Owner keys are stored in a separate encrypted blob and are not decrypted on a normal unlock. Type the account name and re-enter the wallet password; the key is wiped after signing.')}</p> : null}
        <p className="risk-type-hint">{t(`请输入账户名「${confirmName}」以确认你了解后果。`, `Type the account name “${confirmName}” to confirm you understand the consequences.`)}</p>
        <input className="risk-name" data-testid="ack" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={confirmName} />
        {view.requiresOwner ? <input className="risk-name" type="password" data-testid="owner-pw" autoComplete="current-password" value={ownerPw} onChange={(e) => setOwnerPw(e.target.value)} placeholder={t('钱包密码', 'Wallet password')} /> : null}
        {view.txError ? <div className="error" data-testid="tx-error">{view.txError}</div> : null}
        <div className="row">
          <button onClick={onReject} data-testid="reject">{t('拒绝', 'Reject')}</button>
          <button className="primary" data-testid="approve" disabled={busy || !acked || !!view.txError} onClick={() => onApprove({ ownerPassword: ownerPw || undefined, confirmName: typed })}>{view.broadcast ? t('签名并广播', 'Sign and broadcast') : t('签名', 'Sign')}</button>
        </div>
      </div>
    );
  }

  return (
    <>
      <h1>{view.broadcast ? t('签名并广播交易', 'Sign and broadcast') : t('签名交易(不广播)', 'Sign transaction (do not broadcast)')}</h1>
      <div className={`risk risk-${desc.risk}`} data-testid="risk">{t('风险等级', 'Risk')}:{riskWord}</div>
      {high ? (
        <div className="risk-banner">
          <b>{t('已确认高风险操作', 'High-risk operation confirmed')}</b>
          <input className="risk-name" data-testid="ack" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
        </div>
      ) : null}
      {view.txError ? <div className="error" data-testid="tx-error">{view.txError}</div> : null}
      {details}
      <div className="row">
        <button onClick={onReject} data-testid="reject">{t('拒绝', 'Reject')}</button>
        <button className="primary" data-testid="approve" disabled={busy || !acked || !!view.txError} onClick={() => onApprove({ ownerPassword: ownerPw || undefined, confirmName: typed })}>{view.broadcast ? t('签名并广播', 'Sign and broadcast') : t('签名', 'Sign')}</button>
      </div>
    </>
  );
}

function SwapBox({ check, view }: { check: SwapCheck; view: ApprovalView }) {
  const t = useT();
  const a = (id: string) => view.assets?.[id];
  const fmt = (amt: string | number, id: string) => `${formatAmount(String(amt), a(id)?.precision ?? 0)} ${a(id)?.symbol ?? id}`;
  const p = check.pool;
  if (!p) return <div className="warn" data-testid="swap-check">{t('流动池检查失败:', 'Pool check failed:')}{check.error}</div>;
  const outId = (() => {
    try {
      const tx = deserializeTransaction(hexToBytes(view.txHex ?? ''), view.prefix);
      return String((tx.operations[Number(check.path)]?.[1] as any)?.min_to_receive?.asset_id ?? '');
    } catch { return ''; }
  })();
  return (
    <div className="swap-check" data-testid="swap-check">
      <div className="op-title">{t('流动池', 'Pool')} {p.id}{t('(链上当前状态)', ' (current on-chain state)')}</div>
      <table><tbody>
        <tr><th>{t('交易对', 'Pair')}</th><td>{a(p.asset_a)?.symbol ?? p.asset_a} / {a(p.asset_b)?.symbol ?? p.asset_b}</td></tr>
        <tr><th>{t('份额资产', 'Share asset')}</th><td>{a(p.share_asset)?.symbol ?? p.share_asset} ({p.share_asset})</td></tr>
        <tr><th>{t('池内余额', 'Pool balances')}</th><td>{fmt(p.balance_a, p.asset_a)}<br />{fmt(p.balance_b, p.asset_b)}</td></tr>
        <tr><th>{t('池手续费', 'Pool fees')}</th><td>{t('兑换', 'swap')} {p.taker_fee_percent / 100}% · {t('撤出', 'withdraw')} {p.withdrawal_fee_percent / 100}%</td></tr>
        <tr><th>{t('预计得到', 'Expected')}</th><td data-testid="swap-expected">{check.expectedReceive ? fmt(check.expectedReceive, outId) : t(`无法计算:${check.error}`, `Cannot compute: ${check.error}`)}</td></tr>
        <tr><th>{t('最低接收', 'Minimum received')}</th><td data-testid="swap-min"><b>{fmt(check.minToReceive, outId)}</b></td></tr>
        {check.priceImpactBps !== undefined ? <tr><th>{t('价格影响', 'Price impact')}</th><td>{(check.priceImpactBps / 100).toFixed(2)}%</td></tr> : null}
      </tbody></table>
      {check.enough === false ? <div className="warn">{t('按当前池子状态,可得数量已低于最低接收,节点会拒绝这笔交易(不会成交)。', 'The current pool would pay less than the minimum received; the node will reject this transaction.')}</div> : null}
      <div className="muted small">{t('实际成交以上链时的池子状态为准;低于“最低接收”时交易失败。', 'The fill uses the pool state at inclusion; the transaction fails if it would pay less than the minimum.')}</div>
    </div>
  );
}

function opLabel(op: OpView, lang: 'zh' | 'en') {
  if (lang !== 'en') return op.label;
  return op.name.split('_').filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function OpCard({ op, nested = false, lang }: { op: OpView; nested?: boolean; lang: 'zh' | 'en' }) {
  const riskWord = lang === 'en' ? (RISK_LABEL_EN[op.risk] ?? op.risk) : RISK_LABEL[op.risk];
  return (
    <div className={`op op-${op.risk}${nested ? ' nested' : ''}`} data-testid={nested ? 'nested-op' : 'op'} data-op={op.name}>
      <div className="op-title">#{op.path.split('/').map((x) => (x.startsWith('p') ? Number(x.slice(1)) + 1 : Number(x) + 1)).join('.')} {opLabel(op, lang)} <span className="muted small">{op.name}</span> <span className={`badge risk-${op.risk}`}>{riskWord}</span></div>
      <div className="summary" data-testid="summary">{op.summary}</div>
      <table><tbody>{op.rows.map(([k, v], i) => {
        const label = lang === 'en' && /\(([^)]+)\)$/.test(k)
          ? (k.match(/\(([^)]+)\)$/)?.[1] ?? k).replace(/_/g, ' ')
          : k;
        return <tr key={k + i}><th>{label}</th><td>{v}</td></tr>;
      })}</tbody></table>
      {op.warnings.map((w, i) => <div className="warn" key={w + i}>{w}</div>)}
      {op.nested ? (
        <div className="nested-box" data-testid="nested">
          <div className="muted small">{lang === 'en' ? (op.nestedTitle?.startsWith('提案') ? 'Operations in this proposal' : op.nestedTitle) : op.nestedTitle}</div>
          {op.nested.map((n) => <OpCard op={n} nested key={n.path} lang={lang} />)}
        </div>
      ) : null}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<PrefsProvider><App /></PrefsProvider>);
