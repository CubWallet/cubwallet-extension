import '../lib/hardening';
/**
 * Service worker: the ONLY context that ever sees decrypted private keys.
 * UI pages receive public data, decoded views and results — never key material.
 */
import { ChainClient } from '../lib/chain';
import { bytesToHex, hexToBytes, wipe } from '../lib/bytes';
import { deriveAccountKeys, parsePublicKey, publicKeyFromPrivate, publicKeyToString, wifToPrivateKey, KeyRole } from '../lib/keys';
import { encryptMemo, decryptMemo, randomNonce } from '../lib/memo';
import { NETWORKS, NetworkId } from '../lib/networks';
import { deserializeTransaction, normalizeOperations, serializeTransaction, Transaction, OPS_BY_ID, Operation } from '../lib/ops';
import { collectIds } from '../lib/describe';
import { signTransactionBytes, transactionId } from '../lib/tx';
import { createVault, decryptVault, encryptVault, unlockVault, VaultData, VaultAccount } from '../lib/vault';
import type { AccountMeta, ApprovalView, BalanceView, UiRequest, UiResponse, WalletState } from '../lib/messages';
import { parseAmount } from '../lib/amount';
import * as store from './store';

// ---------------- chain clients ----------------
const clients: Partial<Record<NetworkId, ChainClient>> = {};
function client(n: NetworkId): ChainClient {
  return (clients[n] ??= new ChainClient(NETWORKS[n]));
}

// ---------------- lock state ----------------
const ALARM = 'bts-autolock';

async function isUnlocked() {
  return (await store.getSessionKey()) !== null;
}

async function armAutoLock() {
  const meta = await store.getMeta();
  if (meta.autoLockMinutes > 0) await chrome.alarms.create(ALARM, { delayInMinutes: meta.autoLockMinutes });
}

let lastTouch = 0;
async function touch() {
  // throttle alarm resets to once per 20s
  if (Date.now() - lastTouch < 20_000) return;
  lastTouch = Date.now();
  if (await isUnlocked()) await armAutoLock();
}

async function lock() {
  await store.clearSessionKey();
  await chrome.alarms.clear(ALARM);
  broadcastToDapps({ event: 'lock' });
}

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM) void lock();
});
chrome.idle.setDetectionInterval(60);
chrome.idle.onStateChanged.addListener((s) => {
  if (s === 'locked') void lock();
});
// session storage defaults to TRUSTED_CONTEXTS; set explicitly so content scripts can never read it
void chrome.storage.session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });

async function withVault<T>(fn: (data: VaultData) => Promise<T> | T): Promise<T> {
  const key = await store.getSessionKey();
  if (!key) throw new Error('钱包已锁定');
  const blob = await store.getVaultBlob();
  if (!blob) throw new Error('钱包未创建');
  try {
    const data = await decryptVault(blob, key);
    return await fn(data);
  } finally {
    wipe(key);
  }
}

async function saveVault(data: VaultData) {
  const key = await store.getSessionKey();
  const blob = await store.getVaultBlob();
  if (!key || !blob) throw new Error('钱包已锁定');
  try {
    await store.setVaultBlob(await encryptVault(data, key, blob.kdf));
  } finally {
    wipe(key);
  }
}

// ---------------- state ----------------
async function getState(): Promise<WalletState> {
  const meta = await store.getMeta();
  const blob = await store.getVaultBlob();
  return {
    initialized: !!blob,
    unlocked: await isUnlocked(),
    network: meta.network,
    accounts: meta.accounts.filter((a) => a.network === meta.network),
    selectedAccountId: meta.selected[meta.network] ?? meta.accounts.find((a) => a.network === meta.network)?.id ?? null,
    autoLockMinutes: meta.autoLockMinutes,
    node: clients[meta.network]?.connectedUrl ?? null,
  };
}

function validatePassword(pw: string) {
  if (typeof pw !== 'string' || pw.length < 8) throw new Error('钱包密码至少 8 位');
}

async function addAccountToWallet(network: NetworkId, chainAccount: any, keys: { role: KeyRole; priv: Uint8Array }[], watchOnly: boolean) {
  const meta = await store.getMeta();
  const net = NETWORKS[network];
  const existing = meta.accounts.find((a) => a.id === chainAccount.id && a.network === network);
  const pubs = keys.map((k) => ({ role: k.role, pub: publicKeyToString(publicKeyFromPrivate(k.priv), net.prefix) }));
  if (!watchOnly) {
    await withVault(async (data) => {
      let acc = data.accounts.find((a) => a.id === chainAccount.id && a.chainId === net.chainId);
      if (!acc) {
        acc = { id: chainAccount.id, name: chainAccount.name, chainId: net.chainId, keys: [] };
        data.accounts.push(acc);
      }
      for (const k of keys) {
        const pub = publicKeyToString(publicKeyFromPrivate(k.priv), net.prefix);
        if (!acc.keys.some((x) => x.pub === pub && x.role === k.role)) acc.keys.push({ role: k.role, priv: bytesToHex(k.priv), pub });
      }
      await saveVault(data);
    });
  }
  const entry: AccountMeta = existing ?? { id: chainAccount.id, name: chainAccount.name, network, watchOnly, pubs: [] };
  entry.watchOnly = existing ? existing.watchOnly && watchOnly : watchOnly;
  for (const p of pubs) if (!entry.pubs.some((x) => x.pub === p.pub && x.role === p.role)) entry.pubs.push(p);
  if (!existing) meta.accounts.push(entry);
  meta.selected[network] = entry.id;
  await store.setMeta(meta);
  return entry;
}

function rolesMatching(chainAccount: any, pub: string): KeyRole[] {
  const roles: KeyRole[] = [];
  if ((chainAccount.owner?.key_auths ?? []).some(([k]: [string]) => k === pub)) roles.push('owner');
  if ((chainAccount.active?.key_auths ?? []).some(([k]: [string]) => k === pub)) roles.push('active');
  if (chainAccount.options?.memo_key === pub) roles.push('memo');
  return roles;
}

async function importAccountPassword(name: string, password: string) {
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  const acc = await client(meta.network).getAccountByName(name.trim().toLowerCase());
  if (!acc) throw new Error('链上不存在该账户');
  const derived = deriveAccountKeys(acc.name, password);
  try {
    const keys: { role: KeyRole; priv: Uint8Array }[] = [];
    for (const role of ['owner', 'active', 'memo'] as const) {
      const priv = derived[role];
      const pub = publicKeyToString(publicKeyFromPrivate(priv), net.prefix);
      // a password-derived key may legitimately be used for another role; store under every role it controls
      for (const r of rolesMatching(acc, pub)) keys.push({ role: r, priv });
    }
    if (!keys.some((k) => k.role === 'active' || k.role === 'owner')) throw new Error('账户名或密码不正确(派生公钥与链上权限不匹配)');
    return await addAccountToWallet(meta.network, acc, keys, false);
  } finally {
    wipe(derived.owner); wipe(derived.active); wipe(derived.memo);
  }
}

async function importWif(wif: string) {
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  const priv = wifToPrivateKey(wif);
  try {
    const pub = publicKeyToString(publicKeyFromPrivate(priv), net.prefix);
    const refs = (await client(meta.network).getKeyReferences([pub]))[0] ?? [];
    const ids = [...new Set(refs)];
    if (ids.length === 0) throw new Error('该私钥没有关联任何链上账户');
    const accounts = await client(meta.network).getObjects(ids);
    const added: AccountMeta[] = [];
    for (const acc of accounts) {
      if (!acc) continue;
      const roles = rolesMatching(acc, pub);
      if (roles.length === 0) continue;
      added.push(await addAccountToWallet(meta.network, acc, roles.map((role) => ({ role, priv })), false));
    }
    if (added.length === 0) throw new Error('该私钥不是任何账户的 owner/active/memo 密钥');
    return added;
  } finally {
    wipe(priv);
  }
}

async function addWatchOnly(name: string) {
  const meta = await store.getMeta();
  const acc = await client(meta.network).getAccountByName(name.trim().toLowerCase());
  if (!acc) throw new Error('链上不存在该账户');
  return addAccountToWallet(meta.network, acc, [], true);
}

async function removeAccount(id: string) {
  const meta = await store.getMeta();
  const net = NETWORKS[meta.network];
  await withVault(async (data) => {
    data.accounts = data.accounts.filter((a) => !(a.id === id && a.chainId === net.chainId));
    await saveVault(data);
  });
  meta.accounts = meta.accounts.filter((a) => !(a.id === id && a.network === meta.network));
  if (meta.selected[meta.network] === id) delete meta.selected[meta.network];
  await store.setMeta(meta);
}

// ---------------- balances / resolution ----------------
const assetCache = new Map<string, { symbol: string; precision: number; issuer: string }>();
async function resolveAssets(n: NetworkId, ids: string[]) {
  const key = (id: string) => `${n}:${id}`;
  const missing = ids.filter((id) => !assetCache.has(key(id)));
  if (missing.length) {
    const objs = await client(n).getObjects(missing);
    objs.forEach((o, i) => {
      if (o) assetCache.set(key(missing[i] as string), { symbol: o.symbol, precision: o.precision, issuer: o.issuer });
    });
  }
  const out: Record<string, { symbol: string; precision: number; issuer: string }> = {};
  for (const id of ids) {
    const a = assetCache.get(key(id));
    if (a) out[id] = a;
  }
  return out;
}

async function resolveAccounts(n: NetworkId, ids: string[]) {
  const out: Record<string, string> = {};
  if (!ids.length) return out;
  const objs = await client(n).getObjects(ids);
  objs.forEach((o, i) => {
    if (o?.name) out[ids[i] as string] = o.name;
  });
  return out;
}

async function getBalances(accountId: string): Promise<BalanceView[]> {
  const meta = await store.getMeta();
  const bals = await client(meta.network).getAccountBalances(accountId);
  const assets = await resolveAssets(meta.network, bals.map((b) => b.asset_id));
  return bals
    .map((b) => ({ asset_id: b.asset_id, amount: String(b.amount), symbol: assets[b.asset_id]?.symbol ?? b.asset_id, precision: assets[b.asset_id]?.precision ?? 0 }))
    .sort((a, b) => (a.asset_id === '1.3.0' ? -1 : b.asset_id === '1.3.0' ? 1 : a.symbol.localeCompare(b.symbol)));
}

// ---------------- transactions ----------------
function requiredRole(op: Operation): 'owner' | 'active' {
  // graphene: account_update touching owner or active requires the OWNER authority
  if (OPS_BY_ID.get(op[0])?.name === 'account_update' && (op[1].owner || op[1].active)) return 'owner';
  return 'active';
}

function signerOf(op: Operation): string {
  const def = OPS_BY_ID.get(op[0]);
  const v = def ? op[1][def.signer] : undefined;
  if (typeof v !== 'string') throw new Error('无法确定签名账户');
  return v;
}

async function buildTransaction(n: NetworkId, operations: Operation[]): Promise<{ tx: Transaction; bytes: Uint8Array }> {
  const c = client(n);
  // fill missing / zero fees from the node
  const needFee = operations.map((op) => {
    const f: any = op[1].fee;
    return !f || f.amount === undefined || String(f.amount) === '0';
  });
  for (const op of operations) if (!op[1].fee) op[1].fee = { amount: 0, asset_id: '1.3.0' };
  if (needFee.some(Boolean)) {
    const byAsset = new Map<string, number[]>();
    operations.forEach((op, i) => {
      if (!needFee[i]) return;
      const a = String((op[1].fee as any).asset_id ?? '1.3.0');
      byAsset.set(a, [...(byAsset.get(a) ?? []), i]);
    });
    for (const [assetId, idx] of byAsset) {
      const fees = await c.getRequiredFees(idx.map((i) => operations[i]), assetId);
      idx.forEach((opIndex, k) => {
        const f = fees[k];
        const fee = Array.isArray(f) ? f[0] : f; // proposals return nested arrays (not supported anyway)
        (operations[opIndex] as Operation)[1].fee = { amount: String(fee.amount), asset_id: fee.asset_id };
      });
    }
  }
  const dgp = await c.getDynamicGlobalProperties();
  const headId = hexToBytes(dgp.head_block_id);
  const ref_block_prefix = new DataView(headId.buffer, headId.byteOffset + 4, 4).getUint32(0, true);
  const headTime = Date.parse(dgp.time + 'Z');
  const expiration = new Date(headTime + 10 * 60 * 1000).toISOString().slice(0, 19);
  const tx: Transaction = { ref_block_num: dgp.head_block_number & 0xffff, ref_block_prefix, expiration, operations, extensions: [] };
  const bytes = serializeTransaction(tx); // throws on anything we cannot model
  return { tx, bytes };
}

// ---------------- approvals ----------------
interface Pending {
  view: ApprovalView;
  bytes?: Uint8Array;
  windowId?: number;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}
const pending = new Map<string, Pending>();
const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;

async function openApproval(view: ApprovalView): Promise<unknown> {
  for (const p of pending.values()) if (p.view.origin === view.origin) throw new Error('该站点已有待处理的请求');
  if (pending.size >= 5) throw new Error('待处理请求过多');
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(view.id, new Error('请求超时')), APPROVAL_TIMEOUT_MS);
    const p: Pending = { view, resolve, reject, timer };
    pending.set(view.id, p);
    chrome.windows
      .create({ url: chrome.runtime.getURL(`approval.html?id=${view.id}`), type: 'popup', width: 400, height: 680, focused: true })
      .then((w) => {
        p.windowId = w?.id;
      })
      .catch((e) => finish(view.id, e as Error));
  });
}

function finish(id: string, result: Error | { value: unknown }) {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  clearTimeout(p.timer);
  if (result instanceof Error) p.reject(result);
  else p.resolve(result.value);
}

chrome.windows.onRemoved.addListener((windowId) => {
  for (const [id, p] of pending) if (p.windowId === windowId) finish(id, new Error('用户关闭了确认窗口'));
});

async function viewForSign(n: NetworkId, origin: string, tx: Transaction, bytes: Uint8Array, broadcast: boolean): Promise<ApprovalView> {
  const net = NETWORKS[n];
  // everything shown is derived from the bytes, not from caller-supplied JSON
  const decoded = deserializeTransaction(bytes, net.prefix);
  const ids = collectIds(decoded);
  const meta = await store.getMeta();
  const signers = await Promise.all(
    decoded.operations.map(async (op) => {
      const accountId = signerOf(op);
      const role = requiredRole(op);
      const acc = (await client(n).getObjects([accountId]))[0];
      const mine = meta.accounts.find((a) => a.id === accountId && a.network === n);
      const myPubs = new Set((mine?.pubs ?? []).filter((p) => p.role === role).map((p) => p.pub));
      const auth = acc?.[role];
      const weight = (auth?.key_auths ?? []).filter(([k]: [string]) => myPubs.has(k)).reduce((s: number, [, w]: [string, number]) => s + w, 0);
      return { accountId, role, enoughWeight: !!auth && weight >= auth.weight_threshold };
    }),
  );
  const memos: Record<number, string> = {};
  if (await isUnlocked()) {
    await withVault(async (data) => {
      for (const [i, op] of decoded.operations.entries()) {
        const m: any = op[1].memo;
        if (!m) continue;
        const k = data.accounts.flatMap((a) => a.keys).find((x) => x.pub === m.from || x.pub === m.to);
        if (!k) continue;
        const priv = hexToBytes(k.priv);
        try {
          const other = parsePublicKey(k.pub === m.from ? m.to : m.from).bytes;
          memos[i] = await decryptMemo(priv, other, String(m.nonce), hexToBytes(m.message));
        } catch {
          memos[i] = '(备注解密失败)';
        } finally {
          wipe(priv);
        }
      }
    });
  }
  return {
    id: crypto.randomUUID(),
    kind: 'sign',
    origin,
    network: n,
    chainId: net.chainId,
    prefix: net.prefix,
    createdAt: Date.now(),
    txHex: bytesToHex(bytes),
    broadcast,
    accounts: await resolveAccounts(n, ids.accounts),
    assets: await resolveAssets(n, ids.assets),
    memos,
    signers,
  };
}

async function signStored(p: Pending): Promise<{ signed: Transaction; txid: string }> {
  const v = p.view;
  if (!p.bytes || !v.txHex || bytesToHex(p.bytes) !== v.txHex) throw new Error('internal: bytes mismatch');
  const net = NETWORKS[v.network];
  const decoded = deserializeTransaction(p.bytes, net.prefix); // re-validate exactly what we sign
  return withVault(async (data) => {
    const privs: Uint8Array[] = [];
    try {
      const needed = new Map<string, 'owner' | 'active'>();
      for (const op of decoded.operations) {
        const a = signerOf(op), r = requiredRole(op);
        if (needed.get(a) !== 'owner') needed.set(a, r);
      }
      for (const [accountId, role] of needed) {
        const acc: VaultAccount | undefined = data.accounts.find((a) => a.id === accountId && a.chainId === net.chainId);
        const keys = acc?.keys.filter((k) => k.role === role) ?? [];
        if (!keys.length) throw new Error(`本钱包没有账户 ${accountId} 的 ${role} 私钥`);
        for (const k of keys) privs.push(hexToBytes(k.priv));
      }
      const signatures = signTransactionBytes(net.chainId, p.bytes as Uint8Array, privs);
      return { signed: { ...decoded, signatures }, txid: transactionId(p.bytes as Uint8Array) };
    } finally {
      privs.forEach(wipe);
    }
  });
}

async function resolveApproval(id: string, approved: boolean, accountIds?: string[]) {
  const p = pending.get(id);
  if (!p) throw new Error('请求不存在或已过期');
  if (!approved) {
    finish(id, new Error('用户拒绝了请求'));
    return { rejected: true };
  }
  if (!(await isUnlocked())) throw new Error('请先解锁');
  if (p.view.kind === 'connect') {
    const meta = await store.getMeta();
    const valid = (accountIds ?? []).filter((a) => meta.accounts.some((m) => m.id === a && m.network === p.view.network));
    if (!valid.length) throw new Error('请选择至少一个账户');
    const perms = await store.getPermissions();
    perms[p.view.origin] = { ...(perms[p.view.origin] ?? {}), [p.view.network]: valid };
    await store.setPermissions(perms);
    const accounts = meta.accounts.filter((m) => valid.includes(m.id) && m.network === p.view.network).map((m) => ({ id: m.id, name: m.name }));
    finish(id, { value: accounts });
    return { accounts };
  }
  const { signed, txid } = await signStored(p);
  let broadcasted = false;
  if (p.view.broadcast) {
    await client(p.view.network).broadcastTransaction(signed);
    broadcasted = true;
  }
  const result = { txid, broadcasted, signed_transaction: signed };
  finish(id, { value: result });
  return result;
}

async function prepareTransfer(req: Extract<UiRequest, { type: 'prepareTransfer' }>) {
  const meta = await store.getMeta();
  const n = meta.network, net = NETWORKS[n];
  const from = meta.accounts.find((a) => a.id === req.from && a.network === n);
  if (!from || from.watchOnly) throw new Error('该账户没有私钥(观察账户)');
  const to = await client(n).getAccountByName(req.to.trim().toLowerCase());
  if (!to) throw new Error('收款账户不存在');
  const asset = (await resolveAssets(n, [req.assetId]))[req.assetId];
  if (!asset) throw new Error('资产不存在');
  const amount = parseAmount(req.amount, asset.precision);
  const op: Record<string, unknown> = {
    fee: { amount: 0, asset_id: '1.3.0' }, from: from.id, to: to.id, amount: { amount: amount.toString(), asset_id: req.assetId }, extensions: [],
  };
  if (req.memo && req.memo.length) {
    const fromAcc = (await client(n).getObjects([from.id]))[0];
    const fromMemoPub: string = fromAcc.options.memo_key;
    const toMemoPub: string = to.options.memo_key;
    const nonce = randomNonce();
    op.memo = await withVault(async (data) => {
      const k = data.accounts.find((a) => a.id === from.id && a.chainId === net.chainId)?.keys.find((x) => x.pub === fromMemoPub);
      if (!k) throw new Error('本钱包没有该账户当前的备注(memo)私钥,无法加密备注');
      const priv = hexToBytes(k.priv);
      try {
        const ct = await encryptMemo(priv, parsePublicKey(toMemoPub).bytes, nonce, req.memo as string);
        return { from: fromMemoPub, to: toMemoPub, nonce, message: bytesToHex(ct) };
      } finally {
        wipe(priv);
      }
    });
  }
  const { tx, bytes } = await buildTransaction(n, normalizeOperations([['transfer', op]]));
  const view = await viewForSign(n, 'internal:popup', tx, bytes, true);
  const pend = openApproval(view);
  const p = pending.get(view.id);
  if (p) p.bytes = bytes;
  pend.catch(() => {});
  return { requestId: view.id };
}

// ---------------- UI message router ----------------
function isExtensionPage(sender: chrome.runtime.MessageSender) {
  return sender.id === chrome.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(chrome.runtime.getURL(''));
}

declare const __SMOKE__: boolean;

async function handleUi(req: UiRequest): Promise<unknown> {
  if (__SMOKE__ && (req as any).type === 'debugImportUnchecked') {
    // SMOKE-TEST BUILD ONLY (stripped from release builds): attach a WIF to an
    // existing chain account WITHOUT authority checks, so the signing pipeline can be
    // exercised end-to-end without owning a real account. Signatures produced this
    // way are not valid for the chain account and nothing is broadcast.
    const r = req as any;
    const meta = await store.getMeta();
    const acc = await client(meta.network).getAccountByName(r.name);
    const priv = wifToPrivateKey(r.wif);
    try {
      return await addAccountToWallet(meta.network, acc, [{ role: 'active', priv }, { role: 'owner', priv }], false);
    } finally {
      wipe(priv);
    }
  }
  switch (req.type) {
    case 'ping':
      return 'pong';
    case 'getState':
      return getState();
    case 'createWallet': {
      if (await store.getVaultBlob()) throw new Error('钱包已存在');
      validatePassword(req.password);
      const { blob, key } = await createVault(req.password, { accounts: [] });
      await store.setVaultBlob(blob);
      await store.setSessionKey(key);
      wipe(key);
      await armAutoLock();
      return getState();
    }
    case 'unlock': {
      const blob = await store.getVaultBlob();
      if (!blob) throw new Error('钱包未创建');
      const { key } = await unlockVault(req.password, blob);
      await store.setSessionKey(key);
      wipe(key);
      await armAutoLock();
      broadcastToDapps({ event: 'unlock' });
      return getState();
    }
    case 'lock':
      await lock();
      return getState();
    case 'setNetwork': {
      if (!NETWORKS[req.network]) throw new Error('unknown network');
      const meta = await store.getMeta();
      meta.network = req.network;
      await store.setMeta(meta);
      broadcastToDapps({ event: 'chainChanged', data: { chainId: NETWORKS[req.network].chainId, network: req.network } });
      return getState();
    }
    case 'setAutoLock': {
      const m = Math.floor(req.minutes);
      if (!(m >= 1 && m <= 240)) throw new Error('自动锁定时间需在 1~240 分钟');
      const meta = await store.getMeta();
      meta.autoLockMinutes = m;
      await store.setMeta(meta);
      if (await isUnlocked()) await armAutoLock();
      return getState();
    }
    case 'selectAccount': {
      const meta = await store.getMeta();
      if (!meta.accounts.some((a) => a.id === req.id && a.network === meta.network)) throw new Error('账户不存在');
      meta.selected[meta.network] = req.id;
      await store.setMeta(meta);
      return getState();
    }
    case 'importAccountPassword':
      return importAccountPassword(req.name, req.password);
    case 'importWif':
      return importWif(req.wif);
    case 'addWatchOnly':
      return addWatchOnly(req.name);
    case 'removeAccount':
      await removeAccount(req.id);
      return getState();
    case 'getBalances':
      return getBalances(req.accountId);
    case 'prepareTransfer':
      return prepareTransfer(req);
    case 'getApproval': {
      const p = pending.get(req.id);
      if (!p) throw new Error('请求不存在或已过期');
      // refresh memo decryption after an unlock that happened inside the approval window
      if (p.view.kind === 'sign' && p.bytes && Object.keys(p.view.memos ?? {}).length === 0 && (await isUnlocked())) {
        const refreshed = await viewForSign(p.view.network, p.view.origin, deserializeTransaction(p.bytes, p.view.prefix), p.bytes, !!p.view.broadcast);
        p.view = { ...refreshed, id: p.view.id, createdAt: p.view.createdAt };
      }
      if (p.view.kind === 'connect') {
        const meta = await store.getMeta();
        p.view.candidates = meta.accounts.filter((a) => a.network === p.view.network).map((a) => ({ id: a.id, name: a.name, watchOnly: a.watchOnly }));
      }
      return p.view;
    }
    case 'resolveApproval':
      return resolveApproval(req.id, req.approved, req.accountIds);
    case 'listPermissions':
      return store.getPermissions();
    case 'revokePermission': {
      const perms = await store.getPermissions();
      delete perms[req.origin];
      await store.setPermissions(perms);
      return perms;
    }
    default:
      throw new Error(`unknown request: ${(req as { type?: string }).type}`);
  }
}

chrome.runtime.onMessage.addListener((req: UiRequest, sender, sendResponse: (r: UiResponse) => void) => {
  if (!isExtensionPage(sender)) {
    sendResponse({ ok: false, error: 'forbidden' });
    return false;
  }
  void touch();
  handleUi(req).then(
    (result) => sendResponse({ ok: true, result }),
    (e) => sendResponse({ ok: false, error: (e as Error).message || String(e) }),
  );
  return true;
});

// ---------------- dApp provider (content-script ports) ----------------
const dappPorts = new Set<chrome.runtime.Port>();

function broadcastToDapps(msg: { event: string; data?: unknown }) {
  for (const p of dappPorts) {
    try {
      p.postMessage({ type: 'event', ...msg });
    } catch {
      /* ignore */
    }
  }
}

function allowedOrigin(origin: string | undefined): origin is string {
  if (!origin) return false;
  return /^https:\/\/[^/]+$/.test(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

async function permittedAccounts(origin: string, n: NetworkId): Promise<{ id: string; name: string }[]> {
  const perms = await store.getPermissions();
  const ids = perms[origin]?.[n] ?? [];
  const meta = await store.getMeta();
  return meta.accounts.filter((a) => a.network === n && ids.includes(a.id)).map((a) => ({ id: a.id, name: a.name }));
}

async function handleDapp(origin: string, method: string, params: any): Promise<unknown> {
  const meta = await store.getMeta();
  const n = meta.network;
  switch (method) {
    case 'bts_chainId':
      return { chainId: NETWORKS[n].chainId, network: n };
    case 'bts_accounts':
      return (await isUnlocked()) ? permittedAccounts(origin, n) : [];
    case 'bts_requestAccounts': {
      const existing = await permittedAccounts(origin, n);
      if (existing.length && (await isUnlocked())) return existing;
      const view: ApprovalView = {
        id: crypto.randomUUID(), kind: 'connect', origin, network: n, chainId: NETWORKS[n].chainId, prefix: NETWORKS[n].prefix, createdAt: Date.now(),
      };
      return openApproval(view);
    }
    case 'bts_signTransaction':
    case 'bts_signAndBroadcast': {
      const allowed = await permittedAccounts(origin, n);
      if (!allowed.length) throw new Error('未授权:请先调用 bts_requestAccounts');
      const operations = normalizeOperations(params?.operations);
      for (const op of operations) {
        const s = signerOf(op);
        if (!allowed.some((a) => a.id === s)) throw new Error(`账户 ${s} 未授权给此站点`);
        const m = meta.accounts.find((a) => a.id === s && a.network === n);
        if (!m || m.watchOnly) throw new Error(`账户 ${s} 在钱包中没有私钥`);
      }
      const { tx, bytes } = await buildTransaction(n, operations);
      const view = await viewForSign(n, origin, tx, bytes, method === 'bts_signAndBroadcast');
      const pr = openApproval(view);
      const p = pending.get(view.id);
      if (p) p.bytes = bytes;
      return pr;
    }
    default:
      throw new Error(`不支持的方法: ${method}`);
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'bts-dapp') return;
  const origin = port.sender?.origin;
  // only top-level frames from https (or localhost) origins
  if (!allowedOrigin(origin) || port.sender?.frameId !== 0 || port.sender?.id !== chrome.runtime.id) {
    port.disconnect();
    return;
  }
  dappPorts.add(port);
  port.onDisconnect.addListener(() => dappPorts.delete(port));
  port.onMessage.addListener((msg: { id: number; method: string; params?: unknown }) => {
    if (!msg || typeof msg.id !== 'number' || typeof msg.method !== 'string') return;
    void touch();
    handleDapp(origin, msg.method, msg.params).then(
      (result) => port.postMessage({ type: 'response', id: msg.id, result }),
      (e) => port.postMessage({ type: 'response', id: msg.id, error: (e as Error).message || String(e) }),
    );
  });
});
