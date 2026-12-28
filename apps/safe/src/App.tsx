import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { DEFAULT_EXPIRATION_SEC, LONG_EXPIRATION_SEC, WALLET_MAX_EXPIRATION_SEC, exceedsWalletExpiration, signedJson, txidOf } from './lib/safe-tx';
import { QUEUE_URL } from './lib/config';
import { countdown, inspectTransaction, type InspectedTx } from './lib/inspect';
import { resolveAccount, broadcastTransaction } from './lib/node';
import {
  addSignatures, enqueue, exportLocalQueue, importLocalQueue, listQueue, markBroadcasted, queueConfigured, type QueueRecord,
} from './lib/queue';
import { buildTransfer } from './lib/transfer';
import {
  chainInfo, connectedAccounts, cosignTransaction, requestAccounts, waitForProvider,
  walletMissingMessage, walletUnauthorizedMessage, type Account, type Provider,
} from './lib/wallet';
import { HelpTip } from '../../../src/lib/help-tip';
import { GLOSSARY } from '../../../src/lib/glossary';

const EXPIRY_CHOICES = [
  { sec: DEFAULT_EXPIRATION_SEC, label: '50 分钟（默认，当前小熊钱包可签）' },
  { sec: 3600, label: '1 小时' },
  { sec: 43200, label: '12 小时' },
  { sec: LONG_EXPIRATION_SEC, label: '23 小时 50 分钟' },
];

export function App() {
  const [provider, setProvider] = useState<Provider | null>(null);
  const [walletReady, setWalletReady] = useState(false);
  const [account, setAccount] = useState<Account | null>(null);
  const [wrongNetwork, setWrongNetwork] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [asset, setAsset] = useState('BTS');
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const [expirationSec, setExpirationSec] = useState(DEFAULT_EXPIRATION_SEC);
  const [building, setBuilding] = useState(false);

  const [importAccount, setImportAccount] = useState('');
  const [importJson, setImportJson] = useState('');

  const [queueAccount, setQueueAccount] = useState('');
  const [queueId, setQueueId] = useState('');
  const [rows, setRows] = useState<QueueRecord[]>([]);
  const [inspected, setInspected] = useState<Record<string, InspectedTx>>({});
  const [now, setNow] = useState(Date.now());
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const next = await waitForProvider();
      if (!alive) return;
      setProvider(next);
      setWalletReady(true);
      if (!next) return;
      const info = await chainInfo(next).catch(() => null);
      setWrongNetwork(info && !info.mainnet ? info.network : null);
      const accounts = await connectedAccounts(next).catch(() => [] as Account[]);
      if (accounts[0]) setAccount(accounts[0]);
    })();
    return () => { alive = false; };
  }, []);

  const refreshInspect = useCallback(async (list: QueueRecord[]) => {
    const next: Record<string, InspectedTx> = {};
    for (const row of list) {
      try { next[row.id] = await inspectTransaction(row.transaction); }
      catch (e) { next[row.id] = { operations: [{ label: '无法解码', lines: [(e as Error).message] }], signatures: [], authorities: [], weightSatisfied: false }; }
    }
    setInspected(next);
  }, []);

  const loadQueue = useCallback(async (raw: string) => {
    setError(null);
    const acc = await resolveAccount(raw);
    setQueueId(acc.id);
    setQueueAccount(acc.name);
    localStorage.setItem('cubwallet-safe-last-account', acc.name);
    const list = await listQueue(acc.id);
    setRows(list);
    await refreshInspect(list);
  }, [refreshInspect]);

  useEffect(() => {
    const saved = localStorage.getItem('cubwallet-safe-last-account');
    if (saved) void loadQueue(saved).catch(() => undefined);
  }, [loadQueue]);

  const connect = async () => {
    setError(null);
    if (!provider) { setError(walletMissingMessage()); return; }
    try {
      const accounts = await requestAccounts(provider);
      if (!accounts.length) throw new Error(walletUnauthorizedMessage());
      setAccount(accounts[0]!);
    } catch (e) {
      setError((e as Error).message || walletUnauthorizedMessage());
    }
  };

  const submitTransfer = async () => {
    setBuilding(true); setError(null); setNotice(null);
    try {
      const built = await buildTransfer({ from, to, asset, amount, memo, expirationSec, provider });
      await enqueue(built.account, built.transaction);
      setNotice(`转账已加入队列，交易 ID ${txidOf(built.transaction)}`);
      setQueueAccount(from);
      await loadQueue(built.account);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBuilding(false);
    }
  };

  const submitImport = async () => {
    setError(null); setNotice(null);
    try {
      let parsed: unknown;
      try { parsed = JSON.parse(importJson) as unknown; }
      catch { throw new Error('交易 JSON 无法解析，请粘贴完整的交易对象'); }
      const acc = await resolveAccount(importAccount || queueAccount || from);
      const record = await enqueue(acc.id, parsed);
      setNotice(`交易 ${record.id} 已加入 ${acc.name} 的队列`);
      await loadQueue(acc.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const cosign = async (row: QueueRecord) => {
    setBusyId(row.id); setError(null); setNotice(null);
    try {
      if (!provider) throw new Error(walletMissingMessage());
      const allowed = await connectedAccounts(provider);
      if (!allowed.length) {
        const requested = await requestAccounts(provider).catch(() => []);
        if (!requested.length) throw new Error(walletUnauthorizedMessage());
        setAccount(requested[0]!);
      }
      const result = await cosignTransaction(provider, signedJson(row.transaction, row.transaction.signatures));
      const signed = result.signed ?? result.signed_transaction;
      await addSignatures(row.id, signed.signatures ?? [], signed);
      setNotice(result.weightSatisfied ? '补签完成，当前权重已达到阈值。' : '补签完成，签名已写回队列。');
      if (queueId) await loadQueue(queueId);
    } catch (e) {
      const message = (e as Error).message || '';
      if (/未授权|请先调用 bts_requestAccounts/.test(message)) setError(walletUnauthorizedMessage());
      else setError(message);
    } finally {
      setBusyId(null);
    }
  };

  const broadcast = async (row: QueueRecord) => {
    setBusyId(row.id); setError(null); setNotice(null);
    try {
      const txid = await broadcastTransaction(signedJson(row.transaction, row.transaction.signatures));
      await markBroadcasted(row.id, txid);
      setNotice(`已广播，交易 ID ${txid}`);
      if (queueId) await loadQueue(queueId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const copyJson = async (row: QueueRecord) => {
    await navigator.clipboard.writeText(JSON.stringify(signedJson(row.transaction, row.transaction.signatures), null, 2));
    setNotice(row.transaction.signatures.length ? '已复制交易 JSON' : '已复制交易 JSON（当前还没有签名）');
  };

  const downloadJson = (row: QueueRecord) => {
    const blob = new Blob([JSON.stringify(signedJson(row.transaction, row.transaction.signatures), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${row.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const localHint = useMemo(() => queueConfigured()
    ? `队列服务：${QUEUE_URL}`
    : '未配置队列后端地址。当前使用浏览器本地队列，可用导入/导出 JSON 与其他签名人交换。构建时设置 VITE_SAFE_QUEUE_URL 后即可使用在线队列。', []);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img src={`${import.meta.env.BASE_URL}logo.png`} width={30} height={30} alt="" />
          <span>CubWallet <b>Safe</b></span>
        </div>
        <div className="top-right">
          {account ? <button type="button" className="acct">{account.name}</button> : (
            <button type="button" onClick={() => void connect()} disabled={!walletReady}>
              {!walletReady ? '检测钱包…' : provider ? '连接钱包' : '未安装钱包'}
            </button>
          )}
        </div>
      </header>
      {!queueConfigured() ? <div className="banner warn" data-testid="local-mode">{localHint}</div> : <div className="banner ok">{localHint}</div>}
      {wrongNetwork ? <div className="banner bad">小熊钱包当前是 {wrongNetwork}。本页只处理 BitShares 主网。</div> : null}
      {error ? <div className="banner bad" data-testid="error">{error}</div> : null}
      {notice ? <div className="banner ok" data-testid="notice">{notice}</div> : null}
      {walletReady && !provider ? <div className="banner warn">{walletMissingMessage()}</div> : null}

      <main className="page">
        <div>
          <h1 className="label-row">BitShares 多签协作<HelpTip text={GLOSSARY.safeWeight.zh} /></h1>
          <p className="muted">在链下收集签名。页面只构造交易、恢复签名公钥并广播，私钥始终留在小熊钱包里。</p>
        </div>

        <section className="panel">
          <h2>转账</h2>
          <div className="grid">
            <label>付款账户（多签账户）<input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="账户名或 1.2.x" /></label>
            <label>收款账户<input value={to} onChange={(e) => setTo(e.target.value)} placeholder="账户名或 1.2.x" /></label>
            <label>资产<input value={asset} onChange={(e) => setAsset(e.target.value)} placeholder="BTS 或 1.3.x" /></label>
            <label>数量<input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="例如 1.5" /></label>
            <label><span className="label-row">过期时间<HelpTip text={GLOSSARY.safeExpiry.zh} /></span>
              <select value={expirationSec} onChange={(e) => setExpirationSec(Number(e.target.value))}>
                {EXPIRY_CHOICES.map((item) => <option key={item.sec} value={item.sec}>{item.label}</option>)}
              </select>
            </label>
            <label><span className="label-row">备注（可选）<HelpTip text={GLOSSARY.safeMemo.zh} /></span><input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="需要钱包加密付款账户备注" /></label>
          </div>
          {expirationSec > WALLET_MAX_EXPIRATION_SEC ? (
            <p className="muted small">链上允许最长约 1 天。当前小熊钱包会拒绝签署距链头超过 1 小时的交易；若要用钱包补签，请改选 50 分钟或 1 小时。</p>
          ) : null}
          <div className="row">
            <button type="button" onClick={() => void submitTransfer()} disabled={building}>{building ? '正在构造…' : '构造并加入队列'}</button>
          </div>
        </section>

        <section className="panel">
          <h2>导入交易 JSON</h2>
          <label>放入哪个多签账户的队列<input value={importAccount} onChange={(e) => setImportAccount(e.target.value)} placeholder="账户名或 1.2.x" /></label>
          <label>未签名或已部分签名的交易 JSON
            <textarea value={importJson} onChange={(e) => setImportJson(e.target.value)} placeholder='{"ref_block_num":...,"operations":[...],"signatures":[]}' />
          </label>
          <div className="row">
            <button type="button" onClick={() => void submitImport()}>校验并加入队列</button>
          </div>
        </section>

        <section className="panel">
          <h2>待签队列</h2>
          <div className="row">
            <input value={queueAccount} onChange={(e) => setQueueAccount(e.target.value)} placeholder="多签账户名或 1.2.x" />
            <button type="button" onClick={() => void loadQueue(queueAccount).catch((e) => setError((e as Error).message))}>查看队列</button>
            {!queueConfigured() ? (
              <>
                <button type="button" className="ghost" onClick={() => {
                  const blob = new Blob([exportLocalQueue()], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url; a.download = 'cubwallet-safe-queue.json'; a.click();
                  URL.revokeObjectURL(url);
                }}>导出本地队列</button>
                <button type="button" className="ghost" onClick={() => document.getElementById('safe-queue-file')?.click()}>导入本地队列</button>
                <input id="safe-queue-file" type="file" accept="application/json" hidden onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  void file.text().then((text) => importLocalQueue(text)).then((n) => setNotice(`已导入 ${n} 笔`)).catch((err) => setError((err as Error).message));
                }} />
              </>
            ) : null}
          </div>
          {rows.length === 0 ? <p className="muted">这个账户目前没有待签交易。</p> : null}
          {rows.map((row) => {
            const view = inspected[row.id];
            const expired = Date.parse(`${row.transaction.expiration}Z`) <= now && row.status !== 'broadcasted';
            const walletTooLong = !expired && row.status !== 'broadcasted' && exceedsWalletExpiration(row.transaction.expiration, now);
            return (
              <article key={row.id} className="card" data-testid={`tx-${row.id}`}>
                <div className="row">
                  <b className="mono">{row.id}</b>
                  {row.status === 'broadcasted' ? <span className="tag ok">已上链 {row.txid}</span> : expired ? <span className="tag bad">已过期</span> : <span className="tag warn">待签</span>}
                  <span className="muted small label-row">过期 {row.transaction.expiration} UTC · {expired ? '已过期' : countdown(row.transaction.expiration, now)}<HelpTip text={GLOSSARY.safeExpiry.zh} /></span>
                </div>
                {walletTooLong ? <p className="muted small">当前小熊钱包不能签署距链头超过 1 小时的交易。这笔交易的过期时间超过 1 小时，钱包补签会被拒绝。</p> : null}
                {(view?.operations ?? []).map((op, i) => (
                  <div key={i}>
                    <b>{op.label}</b>
                    {op.lines.map((line) => <div key={line} className="small">{line}</div>)}
                  </div>
                ))}
                {(view?.authorities ?? []).map((auth) => (
                  <div key={`${auth.accountId}-${auth.role}`} className="small">
                    <span className="label-row">{auth.accountName}（{auth.accountId}）{auth.role === 'owner' ? ' owner' : ' active'} 权重 {auth.have} / 阈值 {auth.threshold}<HelpTip text={`${GLOSSARY.weight.zh} ${GLOSSARY.threshold.zh}`} /></span>
                    {auth.enough ? ' · 已满足' : ' · 未满足'}
                    <div className="muted">
                      {auth.members.map((m) => `${m.kind === 'account' ? m.name : m.id} 权重 ${m.weight}${m.signed ? ' 已签' : ''}`).join('； ')}
                    </div>
                  </div>
                ))}
                <div className="small">
                  {(view?.signatures ?? []).length === 0 ? <div className="muted">还没有签名</div> : null}
                  {(view?.signatures ?? []).map((sig) => (
                    <div key={sig.signature} className="mono">
                      {sig.pubkey ?? '无法恢复公钥'}
                      {sig.accounts.length ? ` · ${sig.accounts.map((a) => `${a.name}（${a.id}）`).join('，')}` : ''}
                    </div>
                  ))}
                </div>
                <div className="row">
                  <button type="button" onClick={() => void cosign(row)} disabled={expired || row.status === 'broadcasted' || busyId === row.id}>补签</button>
                  <button type="button" onClick={() => void broadcast(row)} disabled={expired || row.status === 'broadcasted' || !view?.weightSatisfied || busyId === row.id}>广播</button>
                  <button type="button" className="ghost" onClick={() => void copyJson(row)}>复制 JSON</button>
                  <button type="button" className="ghost" onClick={() => downloadJson(row)}>下载 JSON</button>
                </div>
              </article>
            );
          })}
        </section>
      </main>
      <footer className="foot">
        <span className="muted small">BitShares 主网 · 签名由小熊钱包完成</span>
      </footer>
    </div>
  );
}
