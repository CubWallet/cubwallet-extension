import '../lib/hardening';
import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { send, useAsync, ErrorBox, Field } from './common';
import type { ApprovalView, SwapCheck, WalletState } from '../lib/messages';
import { formatAmount } from '../lib/amount';
import { localizeError } from '../lib/error-en';
import { deserializeTransaction } from '../lib/ops';
import { describeTransaction, OpView, RISK_LABEL } from '../lib/describe';
import { classifyOpSigners, opSignerLabel } from '../lib/op-signers';
import { formatProposalExpiration } from '../lib/proposal-wrap';
import { isDangerWarning, txFeeSummary } from '../lib/confirm-visual';
import { hexToBytes } from '../lib/bytes';
import { formatHex, HEX_PREVIEW_BYTES, TEXT_PREVIEW_CHARS } from '../lib/sign-message';
import { networkTitle } from '../lib/networks';
import { PrefsProvider, usePrefs, useT } from './prefs';
import { useWhitelist } from './whitelist-store';
import {
  AuthNote, ConfirmFooter, ConfirmSummaryCard, DetailsFold, FeeLine, OpLine, OriginBar, RiskBanner, txErrorAside,
  fiatOfAsset, type PriceMap,
} from './confirm-card';
import { ChangePreview } from './change-preview';
import { assessRiskAck, confirmedOwnerSubmit } from '../lib/risk-ack';
import { OwnerPasswordFields, useOwnerPassword } from './risk-password';
import { PasswordField, cooldownErrorText, usePasswordCooldown } from './unlock-fields';
import { approvalQueueLabel } from '../lib/approval-queue';
import { signApprovalConfirmBlocked } from '../lib/approval-load';

const RISK_LABEL_EN: Record<string, string> = { normal: 'Normal', caution: 'Caution', high: 'High' };

/** 扩展确认窗从 URL 取 id；安卓 App 覆盖层通过全局变量传入同一请求 id。 */
export function readApprovalId(): string {
  const fromUrl = new URLSearchParams(location.search).get('id');
  if (fromUrl) return fromUrl;
  const fromHost = (globalThis as { __CUB_APPROVAL_ID__?: unknown }).__CUB_APPROVAL_ID__;
  return typeof fromHost === 'string' ? fromHost : '';
}

/** 结果已经回到 dApp。确认窗立刻关掉；若浏览器拦住 window.close，后台会再关一次。 */
function closeApprovalUi() {
  if (document.body.classList.contains('android')) {
    window.dispatchEvent(new Event('cw:approval-closed'));
    return;
  }
  window.close();
}

function App() {
  const t = useT();
  const { lang } = usePrefs();
  const id = readApprovalId();
  const [view, setView] = useState<ApprovalView | null>(null);
  const [state, setState] = useState<WalletState | null>(null);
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
    if (!view?.loading) return;
    const timer = setInterval(() => {
      void send<ApprovalView>({ type: 'getApproval', id }).then(setView).catch(() => undefined);
    }, 150);
    return () => clearInterval(timer);
  }, [view?.loading]);
  useEffect(() => {
    document.title = t('小熊钱包 - 确认', 'CubWallet - Confirm');
  }, [lang, t]);

  if (error && !view) return <div className="page"><ErrorBox error={error} /><button onClick={() => closeApprovalUi()}>{t('关闭', 'Close')}</button></div>;
  if (!view || !state) return <div className="center">{t('加载中…', 'Loading…')}</div>;
  const queueLabel = approvalQueueLabel({ pendingCount: view.pendingCount ?? 1, pendingIndex: view.pendingIndex ?? 1 }, lang);
  if (!state.unlocked) {
    return (
      <div className="approval-page">
        {queueLabel ? <div className="approval-queue" data-testid="approval-queue">{queueLabel}</div> : null}
        <UnlockInline onDone={() => void run(load)} origin={view.origin} />
      </div>
    );
  }

  const reject = () => run(async () => { await send({ type: 'resolveApproval', id, approved: false }); closeApprovalUi(); });
  return (
    <div className="approval-page">
      {queueLabel ? <div className="approval-queue" data-testid="approval-queue">{queueLabel}</div> : null}
      {view.kind === 'connect' ? (
        <Connect view={view} busy={busy} onApprove={(ids) => run(async () => {
          await send({ type: 'resolveApproval', id, approved: true, accountIds: ids });
          closeApprovalUi();
        })} onReject={reject} />
      ) : view.kind === 'memo' ? (
        <MemoCrypt view={view} busy={busy} onApprove={() => run(async () => {
          await send({ type: 'resolveApproval', id, approved: true });
          closeApprovalUi();
        })} onReject={reject} />
      ) : view.kind === 'message' ? (
        <SignMessage view={view} busy={busy} onApprove={() => run(async () => {
          await send({ type: 'resolveApproval', id, approved: true });
          closeApprovalUi();
        })} onReject={reject} />
      ) : view.loading || view.loadError || signApprovalConfirmBlocked(view) ? (
        <SignPending view={view} busy={busy} onReject={reject} />
      ) : (
        <Sign view={view} busy={busy} onApprove={(extra) => run(async () => {
          await send({ type: 'resolveApproval', id, approved: true, ownerPassword: extra?.ownerPassword, confirmName: extra?.confirmName });
          closeApprovalUi();
        })} onReject={reject} />
      )}
      <ErrorBox error={error} />
    </div>
  );
}

function UnlockInline({ onDone, origin }: { onDone: () => void; origin: string }) {
  const t = useT();
  const { lang } = usePrefs();
  const [pw, setPw] = useState('');
  const { busy, error, run } = useAsync();
  const cooldown = usePasswordCooldown(error);
  const shownError = cooldownErrorText(error, cooldown, lang);
  return (
    <form className="page" data-testid="unlock-inline" onSubmit={(e) => { e.preventDefault(); if (cooldown > 0) return; void run(async () => { await send({ type: 'unlock', password: pw }); onDone(); }); }}>
      <h1>{t('解锁以继续', 'Unlock to continue')}</h1>
      <p className="muted">{t(`${origin} 发起了一个请求。请先解锁钱包。`, `${origin} sent a request. Unlock the wallet first.`)}</p>
      <Field label={t('钱包密码', 'Wallet password')}><PasswordField value={pw} onChange={setPw} autoFocus testid="unlock-inline-pw" /></Field>
      <ErrorBox error={shownError} />
      <button className="primary" disabled={busy || cooldown > 0} type="submit">{t('解锁', 'Unlock')}</button>
    </form>
  );
}

function Connect({ view, busy, onApprove, onReject }: { view: ApprovalView; busy: boolean; onApprove: (ids: string[]) => void; onReject: () => void }) {
  const t = useT();
  const { lang } = usePrefs();
  const cands = view.candidates ?? [];
  const [sel, setSel] = useState<string[]>(cands.slice(0, 1).map((c) => c.id));
  return (
    <>
      <div className="approval-body">
        <OriginBar origin={view.origin} networkLabel={networkTitle(view.network, lang)} />
        <h1>{t('连接请求', 'Connection request')}</h1>
        <p>{t('该站点请求查看以下账户的账户名和 ID，并可向你', 'This site wants to see the account names and IDs below, and may ')}<b>{t('请求', 'request')}</b>{t('签名（每次签名仍需你确认）。', ' signatures (each one still needs your confirmation).')}</p>
        {cands.length === 0 ? <div className="error">{t('当前网络没有账户', 'No accounts on this network')}</div> : null}
        <ul className="list">
          {cands.map((c) => (
            <li key={c.id}>
              <label>
                <input type="checkbox" checked={sel.includes(c.id)} onChange={(e) => setSel(e.target.checked ? [...sel, c.id] : sel.filter((x) => x !== c.id))} />
                {' '}{c.name}{c.watchOnly ? <span className="muted small">{t(' 观察', ' watch-only')}</span> : null}
              </label>
            </li>
          ))}
        </ul>
      </div>
      <ConfirmFooter
        onReject={onReject}
        onApprove={() => onApprove(sel)}
        rejectLabel={t('拒绝', 'Reject')}
        approveLabel={t('连接', 'Connect')}
        disabled={busy || sel.length === 0}
        busy={busy}
      />
    </>
  );
}

function MemoCrypt({ view, busy, onApprove, onReject }: { view: ApprovalView; busy: boolean; onApprove: () => void; onReject: () => void }) {
  const t = useT();
  const { lang } = usePrefs();
  const memo = view.memo;
  if (!memo) return <div className="page"><button type="button" onClick={onReject}>{t('拒绝', 'Reject')}</button></div>;
  const action = memo.action === 'encrypt' ? t('加密一段文字给对方', 'Encrypt text for the other account')
    : memo.action === 'decrypt' ? t('解密对方发来的内容', 'Decrypt a message from the other account')
    : memo.action === 'sealChatKey' ? t('生成订单聊天密钥并加密给对方。密钥会交给这个网站，用于之后的订单消息。备注私钥不会离开钱包。', 'Create an order chat key and encrypt it for the other account. The site receives the chat key for later messages. The memo private key stays in the wallet.')
    : t('解开订单聊天密钥。解开后的密钥会交给这个网站。备注私钥不会离开钱包。', 'Open an order chat key. The site receives that key. The memo private key stays in the wallet.');
  return (
    <>
      <header className="approval-head">
        <OriginBar origin={view.origin} networkLabel={networkTitle(view.network, lang)} />
        <h1>{t('备注加密', 'Memo cryptography')}</h1>
      </header>
      <div className="approval-body" data-testid="memo-approval">
        <p>{action}</p>
        <table>
          <tbody>
            <tr><td>{t('账户', 'Account')}</td><td>{memo.accountName} <span className="muted small">{memo.accountId}</span></td></tr>
            <tr><td>{t('对方', 'Peer')}</td><td>{memo.peer}</td></tr>
            <tr><td>{t('用途', 'Purpose')}</td><td data-testid="memo-purpose">{memo.purpose}</td></tr>
            {memo.preview ? <tr><td>{t('内容', 'Text')}</td><td>{memo.preview}</td></tr> : null}
          </tbody>
        </table>
      </div>
      <ConfirmFooter onReject={onReject} onApprove={onApprove} rejectLabel={t('拒绝', 'Reject')} approveLabel={t('确认', 'Approve')} disabled={busy} busy={busy} />
    </>
  );
}

function SignMessage({ view, busy, onApprove, onReject }: { view: ApprovalView; busy: boolean; onApprove: () => void; onReject: () => void }) {
  const t = useT();
  const { lang } = usePrefs();
  const [expanded, setExpanded] = useState(false);
  const msg = view.message;
  if (!msg) {
    return (
      <div className="page">
        <p className="error">{t('无法显示这条消息,已拒绝。', 'This message cannot be shown and was rejected.')}</p>
        <button type="button" onClick={onReject} data-testid="reject">{t('拒绝', 'Reject')}</button>
      </div>
    );
  }
  const asHex = msg.showHex || msg.text == null;
  const full = asHex ? formatHex(msg.hex) : (msg.text ?? '');
  const truncated = asHex ? msg.byteLength > HEX_PREVIEW_BYTES : (msg.text ?? '').length > TEXT_PREVIEW_CHARS;
  const shown = !truncated || expanded
    ? full
    : (asHex ? formatHex(msg.hex.slice(0, HEX_PREVIEW_BYTES * 2)) : (msg.text ?? '').slice(0, TEXT_PREVIEW_CHARS));
  const block = msg.blockReason ? (lang === 'en' ? msg.blockReason.en : msg.blockReason.zh) : '';
  return (
    <>
      <header className="approval-head">
        <OriginBar origin={view.origin} networkLabel={networkTitle(view.network, lang)} />
        <h1>{t('签名消息', 'Sign message')}</h1>
        {block ? <div className="error" data-testid="msg-block">{block}</div> : null}
      </header>
      <div className="approval-body">
        <div className="msg-card">
          <table>
            <tbody>
              <tr>
                <th>{t('账户', 'Account')}</th>
                <td data-testid="msg-account">{msg.accountName} ({msg.accountId})</td>
              </tr>
              <tr>
                <th>{t('密钥', 'Key')}</th>
                <td data-testid="msg-role">{t('备注公钥 (memo)', 'Memo public key (memo)')}</td>
              </tr>
              <tr>
                <th>{t('公钥', 'Public key')}</th>
                <td data-testid="msg-pubkey"><code>{msg.pubkey}</code></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div>
          <div className="muted small">{t('消息', 'Message')} · {t(`${msg.byteLength} 字节`, `${msg.byteLength} bytes`)}</div>
          {asHex ? (
            <p className="muted small" data-testid="msg-encoding">
              {msg.encoding === 'hex'
                ? t(
                  '这是十六进制字节,不是一段可以直接阅读的文字。下面是字节预览。',
                  'These are hex bytes, not plain text. The preview below is those bytes.',
                )
                : t(
                  '这条消息含有不可打印字符,因此用十六进制显示,避免乱码。',
                  'This message contains non-printable characters, so it is shown in hex.',
                )}
            </p>
          ) : null}
          <pre className="raw msg-body" data-testid="msg-body">{shown}{truncated && !expanded ? '…' : ''}</pre>
          {truncated ? (
            <button type="button" className="link" data-testid="msg-expand" onClick={() => setExpanded((v) => !v)}>
              {expanded ? t('收起', 'Show less') : t('展开全部', 'Show all')}
            </button>
          ) : null}
        </div>
        <div className="warn" data-testid="msg-warning">
          {t(
            '这不是一笔交易,不会被广播。签名只证明你持有下面的密钥,网站可以用它登录或授权。',
            'This is not a transaction and will not be broadcast. Signing proves you control this key. The site can use it to log you in or authorize an action.',
          )}
        </div>
        {msg.alsoAuthority ? (
          <div className="warn" data-testid="msg-key-overlap">
            {t(
              '这条备注公钥同时也在 active 或 owner 权限里。本次只签上面的消息,不会广播。以 chain id 开头的内容会被拒绝。',
              'This memo public key is also in the active or owner authority. This only signs the message above and is not broadcast. Content that starts with a chain id is rejected.',
            )}
          </div>
        ) : null}
      </div>
      <ConfirmFooter
        onReject={onReject}
        onApprove={onApprove}
        rejectLabel={block ? t('关闭', 'Close') : t('拒绝', 'Reject')}
        approveLabel={t('签名', 'Sign')}
        disabled={busy || !!block}
        busy={busy}
      />
    </>
  );
}

function SignPending({ view, busy, onReject }: { view: ApprovalView; busy: boolean; onReject: () => void }) {
  const t = useT();
  const { lang } = usePrefs();
  const failed = !!view.loadError;
  return (
    <>
      <header className="approval-head">
        <OriginBar origin={view.origin} networkLabel={networkTitle(view.network, lang)} />
        <h1>{view.broadcast ? t('确认交易', 'Confirm transaction') : t('签名交易(不广播)', 'Sign transaction (do not broadcast)')}</h1>
        {view.activeOnly ? <p className="muted small" data-testid="active-only">{t('只用活跃权限签名，不会广播。', 'Signs with the active authority only and does not broadcast.')}</p> : null}
      </header>
      <div className="approval-body" data-testid={failed ? 'approval-load-error' : 'approval-loading'}>
        {failed ? (
          <p className="error">{view.loadError}</p>
        ) : (
          <p className="muted">{t('正在加载交易详情…', 'Loading transaction details…')}</p>
        )}
      </div>
      <ConfirmFooter
        onReject={onReject}
        onApprove={() => undefined}
        rejectLabel={t('拒绝', 'Reject')}
        approveLabel={view.broadcast ? t('签名并广播', 'Sign and broadcast') : t('签名', 'Sign')}
        disabled
        busy={busy}
      />
    </>
  );
}

function Sign({ view, busy, onApprove, onReject }: { view: ApprovalView; busy: boolean; onApprove: (extra?: { ownerPassword?: string; confirmName?: string }) => void; onReject: () => void }) {
  const t = useT();
  const { lang, settings } = usePrefs();
  const currency = settings?.preferences.currency ?? 'CNY';
  const [typed, setTyped] = useState('');
  const pw = useOwnerPassword();
  const [showRaw, setShowRaw] = useState(false);
  const [prices, setPrices] = useState<PriceMap | null>(null);
  useWhitelist(view.network);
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
      return { tx: null, desc: null, err: localizeError((e as Error).message, lang) };
    }
  }, [view, lang]);

  useEffect(() => {
    if (!decoded.tx || currency === 'none') { setPrices(null); return; }
    const ids = new Set<string>();
    for (const op of decoded.desc?.ops ?? []) {
      if (op.visual.send) ids.add(op.visual.send.assetId);
      if (op.visual.receive) ids.add(op.visual.receive.assetId);
    }
    const fee = decoded.tx ? txFeeSummary(decoded.tx, { accounts: view.accounts ?? {}, assets: view.assets ?? {}, myAccounts: [] }) : null;
    if (fee) ids.add(fee.assetId);
    if (!ids.size) return;
    void send<{ assets: PriceMap }>({ type: 'getPrices', assetIds: [...ids] }).then((r) => setPrices(r.assets), () => setPrices(null));
  }, [decoded.tx, currency, view]);

  if (decoded.err || !decoded.tx || !decoded.desc) return <div className="error">{t('无法解析待签名数据,已拒绝:', 'Could not parse the data to be signed; rejected:')}{decoded.err}<button onClick={onReject}>{t('拒绝', 'Reject')}</button></div>;
  const { tx, desc } = decoded;
  const heldPubs = (view.keys ?? []).filter((k) => k.have).map((k) => k.pub);
  const signerSides = tx.operations.map((op) => classifyOpSigners(op, view.myAccounts ?? [], heldPubs));
  const signerLabels = signerSides.map((side) => opSignerLabel(side, lang));
  const mixedSigners = signerSides.some((side) => side !== 'wallet');
  const sim = view.simulation;
  const high = !!(sim?.highRisk || sim?.risk === 'high' || desc.risk === 'high' || view.requiresOwner);
  const expectedName = sim?.confirmName || (view.ownerAccounts?.[0] && (view.accounts?.[view.ownerAccounts[0]] || view.ownerAccounts[0])) || (view.signers?.[0] && (view.accounts?.[view.signers[0].accountId] || view.signers[0].accountId)) || '';
  const gate = assessRiskAck({
    high,
    requiresOwner: !!view.requiresOwner,
    typedName: typed,
    expectedName,
    password: pw.password,
    verifiedPassword: pw.verifiedPassword,
    rejectedPassword: pw.rejectedPassword,
    failure: pw.failure,
    txError: view.txError,
    busy: busy || pw.checking,
  });
  const riskWord = lang === 'en' ? (RISK_LABEL_EN[desc.risk] ?? desc.risk) : RISK_LABEL[desc.risk];
  const weightProblems = (view.signers ?? []).filter((s) => !s.enoughWeight);
  const missingKeys = (view.keys ?? []).filter((k) => !k.have);
  const resolved = { accounts: view.accounts ?? {}, assets: view.assets ?? {}, myAccounts: view.myAccounts ?? [] };
  const fee = txFeeSummary(tx, resolved);

  const dangerNotes: string[] = [];
  for (const op of desc.ops) {
    for (const w of op.warnings) if (isDangerWarning(w)) dangerNotes.push(w);
    for (const n of op.nested ?? []) for (const w of n.warnings) if (isDangerWarning(w)) dangerNotes.push(w);
  }
  for (const k of missingKeys) dangerNotes.push(t(`本钱包没有公钥 ${k.pub} 对应的私钥,签名会失败。`, `This wallet does not have the private key for ${k.pub}; signing will fail.`));
  for (const s of weightProblems) {
    dangerNotes.push(t(`账户 ${s.accountId} 的 ${s.role} 权限:本钱包的密钥权重不足阈值,签名可能不足以通过链上验证(多签)。`, `Account ${s.accountId} ${s.role}: keys in this wallet do not meet the weight threshold (multisig).`));
  }
  for (const w of view.swaps ?? []) {
    if (w.enough === false) dangerNotes.push(t('按当前池子状态,可得数量已低于最低接收,节点会拒绝这笔交易(不会成交)。', 'The current pool would pay less than the minimum received; the node will reject this transaction.'));
  }
  const uniqueNotes = [...new Set(dangerNotes)];
  const showBanner = high || desc.risk !== 'normal' || uniqueNotes.length > 0;

  const approve = () => {
    const payload = confirmedOwnerSubmit(gate, !!view.requiresOwner);
    if (!payload) return;
    onApprove({ ownerPassword: payload.ownerPassword, confirmName: payload.confirmName });
  };
  const approveLabel = view.broadcast ? t('签名并广播', 'Sign and broadcast') : t('签名', 'Sign');
  const rejectLabel = t('拒绝', 'Reject');

  if (gate.showWall) {
    return (
      <div className="risk-wall" data-testid="risk-wall">
        <div className="risk-wall-body">
        <OriginBar origin={view.origin} networkLabel={networkTitle(view.network, lang)} />
        <h1>{t('高风险操作', 'High-risk operation')}</h1>
        <ChangePreview preview={sim?.preview ?? null} lang={lang} />
        <div className="muted small" data-testid="op-count">{t(`共 ${sim?.opCount ?? desc.opCount ?? desc.ops.length} 个操作`, `${sim?.opCount ?? desc.opCount ?? desc.ops.length} operations`)}</div>
        <div className={`risk risk-high`} data-testid="risk">{t('风险等级', 'Risk')}:{riskWord}</div>
        <ul className="risk-reasons">
          {(sim?.highRiskReasons ?? []).map((r) => <li key={r.zh}>{lang === 'en' ? r.en : r.zh}</li>)}
        </ul>
        {desc.ops.map((op, i) => (
          <div key={op.path} className="risk-wall-op">
            <div className="summary" data-testid="headline">{op.headline}</div>
            {view.activeOnly || mixedSigners ? <div className="op-signer" data-testid="op-signer">{signerLabels[i]}</div> : null}
            <div className="summary" data-testid="summary" hidden>{op.summary}</div>
            {op.warnings.filter(isDangerWarning).map((w, i) => <div className="warn" key={w + i}>{w}</div>)}
            {op.nested?.length ? (
              <ol className="risk-nested">
                {op.nested.map((n) => <li key={n.path} data-testid="nested-op">{n.headline}{n.risk === 'high' ? <span className="badge risk-high">{t('高', 'High')}</span> : null}</li>)}
              </ol>
            ) : null}
          </div>
        ))}
        {view.requiresOwner ? <p className="risk-type-hint" data-testid="owner-needed">{t('此交易需要 owner 私钥。owner 密钥单独加密存储,不会在普通解锁时解密。请输入账户名并重新输入钱包密码;签名后密钥会立即从内存清除。', 'This transaction needs the owner private key. Owner keys are stored in a separate encrypted blob and are not decrypted on a normal unlock. Type the account name and re-enter the wallet password; the key is wiped after signing.')}</p> : null}
        <MultisigNote view={view} />
        <p className="risk-type-hint">{t(`请输入账户名「${expectedName}」以确认你了解后果。`, `Type the account name “${expectedName}” to confirm you understand the consequences.`)}</p>
        <input className="risk-name" data-testid="ack" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={expectedName} />
        {view.requiresOwner ? (
          <OwnerPasswordFields
            password={pw.password}
            onChange={pw.setPassword}
            onVerify={() => void pw.verify()}
            error={gate.passwordError}
            busy={pw.checking}
            canVerify={gate.nameOk && pw.password.length > 0 && !gate.passwordVerified}
            verified={gate.passwordVerified}
          />
        ) : null}
        <AuthNote note={view.authNote} txError={view.txError} />
        {txErrorAside(view.txError, view.authNote) ? <div className="error" data-testid="tx-error">{txErrorAside(view.txError, view.authNote)}</div> : null}
        </div>
        <div className="row">
          <button onClick={onReject} data-testid="reject">{rejectLabel}</button>
          <button className="primary" data-testid="approve" disabled={!gate.approveEnabled} onClick={approve}>{approveLabel}</button>
        </div>
      </div>
    );
  }

  const details = (
    <>
      {desc.ops.map((op) => (
        <React.Fragment key={op.path}>
          <OpDetails op={op} lang={lang} />
          {(view.swaps ?? []).filter((w) => w.path === op.path).map((w) => <SwapBox key={w.path} check={w} view={view} />)}
        </React.Fragment>
      ))}
      <div className="muted small" data-testid="tx-meta">{t('过期', 'Expires')} {formatProposalExpiration(String(tx.expiration ?? '')).local} <span className="muted">({t('链上', 'on chain')} {formatProposalExpiration(String(tx.expiration ?? '')).utc})</span> · {t('引用区块', 'Reference block')} {tx.ref_block_num}/{tx.ref_block_prefix} · {t('链标识', 'Chain id')} {view.chainId}</div>
      <button className="link" type="button" data-testid="raw-toggle" onClick={() => setShowRaw(!showRaw)}>{showRaw ? t('隐藏原始数据', 'Hide raw data') : t('查看原始数据', 'View raw data')}</button>
      {showRaw ? <pre className="raw" data-testid="raw-json">{JSON.stringify(tx, null, 2)}{'\n\nhex: '}{view.txHex}</pre> : null}
    </>
  );

  const bannerKind = high || desc.risk === 'high' ? 'high' : desc.risk === 'caution' ? 'caution' : 'warn';

  return (
    <>
      <div className="approval-body">
        <OriginBar origin={view.origin} networkLabel={networkTitle(view.network, lang)} />
        <h1>{view.broadcast ? t('确认交易', 'Confirm transaction') : t('签名交易(不广播)', 'Sign transaction (do not broadcast)')}</h1>
        {view.activeOnly ? <p className="muted small" data-testid="active-only">{t('只用活跃权限签名，不会广播。', 'Signs with the active authority only and does not broadcast.')}</p> : null}
        {view.activeOnly || mixedSigners ? (
          <p className="muted small" data-testid="signer-scope">
            {t(
              '每个操作都会标明由本钱包签名，还是由其他账户签名。本钱包只使用活跃权限，不会代其他账户签名。',
              'Each operation is marked as signed by this wallet or by another account. This wallet uses the active authority only and does not sign for other accounts.',
            )}
          </p>
        ) : null}
        <MultisigNote view={view} />
        <ChangePreview preview={sim?.preview ?? null} lang={lang} />
        <div className="muted small" data-testid="op-count">{t(`共 ${sim?.opCount ?? desc.opCount ?? desc.ops.length} 个操作`, `${sim?.opCount ?? desc.opCount ?? desc.ops.length} operations`)}</div>
        {desc.ops.length === 1 ? (
          <>
            <ConfirmSummaryCard
              visual={desc.ops[0]!.visual}
              lang={lang}
              fiatSend={fiatOfAsset(desc.ops[0]!.visual.send, prices, currency)}
              fiatReceive={fiatOfAsset(desc.ops[0]!.visual.receive, prices, currency)}
            />
            {view.activeOnly || mixedSigners ? <p className="op-signer" data-testid="op-signer">{signerLabels[0]}</p> : null}
          </>
        ) : (
          <div className="op-list" data-testid="op-list">
            {desc.ops.map((op, i) => (
              <OpLine key={op.path} visual={op.visual} lang={lang} risk={op.risk} index={op.index} defaultOpen={op.risk === 'high'} signerLabel={view.activeOnly || mixedSigners ? signerLabels[i] : undefined}>
                <ConfirmSummaryCard
                  visual={op.visual}
                  lang={lang}
                  fiatSend={fiatOfAsset(op.visual.send, prices, currency)}
                  fiatReceive={fiatOfAsset(op.visual.receive, prices, currency)}
                />
                {op.warnings.filter(isDangerWarning).map((w, i) => <div className="warn" key={w + i}>{w}</div>)}
              </OpLine>
            ))}
          </div>
        )}
        {fee ? <FeeLine display={fee.display} fiat={fiatOfAsset(fee, prices, currency)} /> : null}
        {showBanner ? (
          <RiskBanner kind={bannerKind} testid="risk">
            {high ? <b>{t('已确认高风险操作', 'High-risk operation confirmed')} · {riskWord}</b> : desc.risk !== 'normal' ? <b>{t('风险等级', 'Risk')}:{riskWord}</b> : null}
            {uniqueNotes.length ? <ul className="risk-reasons">{uniqueNotes.map((n) => <li key={n}>{n}</li>)}</ul> : null}
          </RiskBanner>
        ) : null}
        {high ? (
          <div className="risk-banner-inputs">
            <input className="risk-name" data-testid="ack" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
            {view.requiresOwner ? (
              <input
                className="risk-name"
                type="password"
                data-testid="owner-pw"
                autoComplete="current-password"
                value={pw.password}
                onChange={(e) => pw.setPassword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  e.stopPropagation();
                }}
                placeholder={t('钱包密码', 'Wallet password')}
              />
            ) : null}
          </div>
        ) : null}
        <AuthNote note={view.authNote} txError={view.txError} />
        {txErrorAside(view.txError, view.authNote) ? <div className="error" data-testid="tx-error">{txErrorAside(view.txError, view.authNote)}</div> : null}
        <DetailsFold defaultOpen={high || desc.risk === 'high'}>{details}</DetailsFold>
      </div>
      <ConfirmFooter
        onReject={onReject}
        onApprove={approve}
        rejectLabel={rejectLabel}
        approveLabel={approveLabel}
        disabled={!gate.approveEnabled}
        busy={busy}
      />
    </>
  );
}

function MultisigNote({ view }: { view: ApprovalView }) {
  const t = useT();
  const { lang } = usePrefs();
  const info = view.multisig;
  if (!info) return null;
  const partial = info.partialNote ? (lang === 'en' ? info.partialNote.en : info.partialNote.zh) : '';
  return (
    <div className="note" data-testid="multisig-note">
      {info.members.map((m) => (
        <div key={`${m.signerId}-${m.requiredId}-${m.role}`}>
          {t(
            `正在用成员账户 ${m.signerName} (${m.signerId}) 为多签账户 ${m.requiredId} 追加签名`,
            `Adding a signature with member account ${m.signerName} (${m.signerId}) for multisig account ${m.requiredId}`,
          )}
        </div>
      ))}
      {info.accounts.map((a) => (
        <div key={`${a.accountId}-${a.role}`}>
          {t(
            `账户 ${a.accountId} 的 ${a.role} 权限：阈值 ${a.threshold}，当前权重 ${a.have}`,
            `Account ${a.accountId} ${a.role} authority: threshold ${a.threshold}, current weight ${a.have}`,
          )}
        </div>
      ))}
      {partial ? <div className="warn" data-testid="multisig-partial">{partial}</div> : null}
    </div>
  );
}

function opLabel(op: OpView, lang: 'zh' | 'en') {
  if (lang !== 'en') return op.label;
  return op.name.split('_').filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function OpDetails({ op, lang, nested = false }: { op: OpView; lang: 'zh' | 'en'; nested?: boolean }) {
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
      {op.warnings.map((w, i) => <div className={isDangerWarning(w) ? 'warn' : 'muted small'} key={w + i}>{w}</div>)}
      {op.nested ? (
        <div className="nested-box" data-testid="nested">
          <div className="muted small">{lang === 'en' ? (op.nestedTitle?.startsWith('提案') ? 'Operations in this proposal' : op.nestedTitle) : op.nestedTitle}</div>
          {op.nested.map((n) => <OpDetails op={n} nested key={n.path} lang={lang} />)}
        </div>
      ) : null}
    </div>
  );
}

function SwapBox({ check, view }: { check: SwapCheck; view: ApprovalView }) {
  const t = useT();
  const { lang } = usePrefs();
  const a = (id: string) => view.assets?.[id];
  const fmt = (amt: string | number, id: string) => `${formatAmount(String(amt), a(id)?.precision ?? 0)} ${a(id)?.symbol ?? id}`;
  const p = check.pool;
  if (!p) return <div className="warn" data-testid="swap-check">{t('流动池检查失败:', 'Pool check failed:')}{localizeError(check.error ?? '', lang)}</div>;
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
        <tr><th>{t('预计得到', 'Expected')}</th><td data-testid="swap-expected">{check.expectedReceive ? fmt(check.expectedReceive, outId) : t(`无法计算:${check.error}`, `Cannot compute: ${localizeError(check.error ?? '', 'en')}`)}</td></tr>
        <tr><th>{t('最低接收', 'Minimum received')}</th><td data-testid="swap-min"><b>{fmt(check.minToReceive, outId)}</b></td></tr>
        {check.priceImpactBps !== undefined ? <tr><th>{t('价格影响', 'Price impact')}</th><td>{(check.priceImpactBps / 100).toFixed(2)}%</td></tr> : null}
      </tbody></table>
      {check.enough === false ? <div className="warn">{t('按当前池子状态,可得数量已低于最低接收,节点会拒绝这笔交易(不会成交)。', 'The current pool would pay less than the minimum received; the node will reject this transaction.')}</div> : null}
      <div className="muted small">{t('实际成交以上链时的池子状态为准;低于“最低接收”时交易失败。', 'The fill uses the pool state at inclusion; the transaction fails if it would pay less than the minimum.')}</div>
    </div>
  );
}

export function mountApproval(root: HTMLElement) {
  const reactRoot = createRoot(root);
  reactRoot.render(<PrefsProvider><App /></PrefsProvider>);
  return reactRoot;
}

if (typeof document !== 'undefined' && document.body?.classList.contains('approval')) {
  const el = document.getElementById('root');
  if (el) mountApproval(el);
}
