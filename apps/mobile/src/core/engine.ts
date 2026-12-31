/**
 * Mobile wallet engine, modelled on MetaMask Mobile's Engine:
 * controllers own vault, accounts, chain, permissions and dApp approvals.
 * The UI never talks to src/lib crypto directly.
 */
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { newBackupPhrase, phrasePublicKeys, phraseToPassword, isValidPhrase } from '../../../../src/lib/backup';
import { bytesToBase64, bytesToHex, hexToBytes, wipe } from '../../../../src/lib/bytes';
import { ChainClient } from '../../../../src/lib/chain';
import { describeOperation } from '../../../../src/lib/describe';
import { fetchHistory } from '../../../../src/lib/history';
import { assertWritableImportKeys } from '../../../../src/lib/import-keys';
import { deriveAccountKeys, parsePublicKey, privateKeyToWif, publicKeyFromPrivate, publicKeyToString, wifToPrivateKey, type KeyRole } from '../../../../src/lib/keys';
import { encryptMemo } from '../../../../src/lib/memo';
import type { AccountMeta, Contact } from '../../../../src/lib/messages';
import { NETWORKS, type NetworkId } from '../../../../src/lib/networks';
import {
  assertSignable, deserializeTransaction, mergeAuthorities, normalizeOperations, requiredAuthorities,
  serializeTransaction, type Operation, type Transaction,
} from '../../../../src/lib/ops';
import { createOwnerRecord, mergeOwnerData, unlockOwnerRecord, writeOwnerRecord, type OwnerVaultRecord } from '../../../../src/lib/owner-vault';
import { MIN_NEW_PASSWORD_LENGTH } from '../../../../src/lib/password';
import {
  createPhraseRecord, hasPhraseIn, normalizeBackupPhrase, readPhraseRecord, upsertPhrase, writePhraseRecord,
  type PhraseVaultRecord,
} from '../../../../src/lib/phrase-vault';
import { defaultSettings, normalizeSettings, type Settings } from '../../../../src/lib/settings';
import { beginSignMessageRequest, findMemoPrivateKey, signMessageBytes } from '../../../../src/lib/sign-message';
import { assertChainId, assertTxTiming } from '../../../../src/lib/tx-guard';
import { buildSignedJson, signTransactionBytes, transactionId } from '../../../../src/lib/tx';
import { createVault, decryptVault, encryptVault, unlockVault, type VaultBlob, type VaultData, type VaultKey } from '../../../../src/lib/vault';
import { deriveBrainKeySet } from '../../../../src/lib/brain-key';
import { accountNameError } from '../../../../src/lib/account-name';
import type {
  ApprovalRequest, BalanceView, BrainKeyHit, ChainPort, HistoryRow, KeyValueStore, MobileMeta, Permissions, WalletSnapshot,
} from './types';
import { DEFAULT_META } from './types';

type Listener = () => void;

interface PendingApproval {
  view: ApprovalRequest;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  run: (ownerPassword?: string) => Promise<unknown>;
}

function rolesMatching(chainAccount: any, pub: string): KeyRole[] {
  const roles: KeyRole[] = [];
  if ((chainAccount.owner?.key_auths ?? []).some(([k]: [string]) => k === pub)) roles.push('owner');
  if ((chainAccount.active?.key_auths ?? []).some(([k]: [string]) => k === pub)) roles.push('active');
  if (chainAccount.options?.memo_key === pub) roles.push('memo');
  return roles;
}

function isLoopbackNode(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

function jsonGet<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

export class MobileEngine {
  private sessionKey: Uint8Array | null = null;
  private lockTimer: ReturnType<typeof setTimeout> | null = null;
  private clients = new Map<NetworkId, ChainPort>();
  private listeners = new Set<Listener>();
  private pending: PendingApproval | null = null;
  chainFactory: (network: NetworkId, nodes: string[]) => ChainPort;

  constructor(private readonly store: KeyValueStore) {
    this.chainFactory = (network, nodes) => new ChainClient(NETWORKS[network], 12_000, nodes);
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }

  get pendingApproval(): ApprovalRequest | null {
    return this.pending?.view ?? null;
  }

  async snapshot(): Promise<WalletSnapshot> {
    const meta = await this.getMeta();
    const settings = await this.getSettings();
    const blob = await this.getVaultBlob();
    const selected = meta.selected[meta.network] ?? meta.accounts.find((a) => a.network === meta.network)?.id ?? null;
    return {
      initialized: !!blob,
      unlocked: !!this.sessionKey,
      network: meta.network,
      accounts: meta.accounts.filter((a) => a.network === meta.network),
      selectedAccountId: selected,
      autoLockMinutes: meta.autoLockMinutes,
      node: this.clientOrNull(meta.network)?.connectedUrl ?? null,
      language: settings.preferences.language,
      biometricEnabled: (await this.store.get('biometric')) === '1',
    };
  }

  async createWallet(password: string): Promise<void> {
    if (password.length < MIN_NEW_PASSWORD_LENGTH) throw new Error('钱包密码至少 10 位');
    if (await this.getVaultBlob()) throw new Error('钱包已创建');
    const { blob, key } = await createVault(password, { accounts: [] });
    await this.store.set('vault', JSON.stringify(blob));
    await this.setMeta({ ...DEFAULT_META });
    await this.store.set('settings', JSON.stringify(defaultSettings()));
    this.holdSession(key, DEFAULT_META.autoLockMinutes);
    this.emit();
  }

  async unlock(password: string): Promise<void> {
    const blob = await this.getVaultBlob();
    if (!blob) throw new Error('钱包未创建');
    const { key } = await unlockVault(password, blob);
    const meta = await this.getMeta();
    this.holdSession(key, meta.autoLockMinutes);
    this.emit();
  }

  async unlockWithSessionKey(keyB64: string): Promise<void> {
    const blob = await this.getVaultBlob();
    if (!blob) throw new Error('钱包未创建');
    const key = Uint8Array.from(atob(keyB64), (c) => c.charCodeAt(0));
    await decryptVault(blob, key);
    const meta = await this.getMeta();
    this.holdSession(key, meta.autoLockMinutes);
    this.emit();
  }

  exportSessionKey(): string | null {
    return this.sessionKey ? bytesToBase64(this.sessionKey) : null;
  }

  lock(): void {
    if (this.sessionKey) wipe(this.sessionKey);
    this.sessionKey = null;
    if (this.lockTimer) clearTimeout(this.lockTimer);
    this.lockTimer = null;
    if (this.pending) {
      this.pending.reject(new Error('钱包已锁定'));
      this.pending = null;
    }
    this.emit();
  }

  touch(): void {
    if (!this.sessionKey) return;
    void this.getMeta().then((meta) => this.armLock(meta.autoLockMinutes));
  }

  async setAutoLockMinutes(minutes: number): Promise<void> {
    const allowed = [1, 5, 15, 30, 60, 240];
    if (!allowed.includes(minutes)) throw new Error('自动锁定时间无效');
    const meta = await this.getMeta();
    meta.autoLockMinutes = minutes;
    await this.setMeta(meta);
    this.armLock(minutes);
    this.emit();
  }

  async setLanguage(language: 'zh' | 'en'): Promise<void> {
    const settings = await this.getSettings();
    settings.preferences.language = language;
    await this.store.set('settings', JSON.stringify(settings));
    this.emit();
  }

  async setNetwork(network: NetworkId): Promise<void> {
    const meta = await this.getMeta();
    meta.network = network;
    await this.setMeta(meta);
    this.emit();
  }

  async setActiveNode(url: string): Promise<void> {
    const meta = await this.getMeta();
    const settings = await this.getSettings();
    settings.networks[meta.network].active = url;
    await this.store.set('settings', JSON.stringify(settings));
    this.clients.get(meta.network)?.close();
    this.clients.delete(meta.network);
    this.emit();
  }

  async connect(): Promise<string | null> {
    const meta = await this.getMeta();
    const client = await this.client(meta.network);
    await client.connect((await this.getSettings()).networks[meta.network].active);
    this.emit();
    return client.connectedUrl;
  }

  generateCreatePhrase(): string[] {
    return newBackupPhrase();
  }

  previewCreateKeys(name: string, phrase: string[]) {
    const err = accountNameError(name.trim().toLowerCase());
    if (err) throw new Error(err);
    const metaNetwork = NETWORKS; // prefix resolved by caller via snapshot
    void metaNetwork;
    return phrase;
  }

  async createAccountFromPhrase(name: string, words: string[], walletPassword: string): Promise<AccountMeta> {
    this.requireUnlocked();
    const accountName = name.trim().toLowerCase();
    const nameErr = accountNameError(accountName);
    if (nameErr) throw new Error('账户名不符合规则');
    if (!isValidPhrase(words)) throw new Error('备份短语无效');
    const password = phraseToPassword(words);
    const meta = await this.getMeta();
    const net = NETWORKS[meta.network];
    const client = await this.client(meta.network);
    const acc = await client.getAccountByName(accountName);
    if (!acc) {
      const pubs = phrasePublicKeys(accountName, password, net.prefix);
      const err = new Error('链上还没有这个账户。请先用下列公钥完成链上注册，再点「已完成注册」。') as Error & { pubs?: typeof pubs };
      err.pubs = pubs;
      throw err;
    }
    const entry = await this.importAccountPassword(accountName, password, walletPassword);
    await this.persistPhrase(walletPassword, entry, net.chainId, password);
    return entry;
  }

  async importAccountPassword(name: string, password: string, walletPassword?: string): Promise<AccountMeta> {
    this.requireUnlocked();
    const meta = await this.getMeta();
    const net = NETWORKS[meta.network];
    const client = await this.client(meta.network);
    const acc = await client.getAccountByName(name.trim().toLowerCase());
    if (!acc) throw new Error('链上不存在该账户');
    const derived = deriveAccountKeys(acc.name, password);
    try {
      const keys: { role: KeyRole; priv: Uint8Array }[] = [];
      for (const role of ['owner', 'active', 'memo'] as const) {
        const priv = derived[role];
        const pub = publicKeyToString(publicKeyFromPrivate(priv), net.prefix);
        for (const r of rolesMatching(acc, pub)) keys.push({ role: r, priv });
      }
      if (!keys.some((k) => k.role === 'active' || k.role === 'owner')) throw new Error('账户名或密码不正确');
      assertWritableImportKeys(keys, false, walletPassword);
      const phrase = walletPassword ? normalizeBackupPhrase(password) : null;
      const entry = await this.addAccount(meta.network, acc, keys, false, walletPassword);
      if (phrase && walletPassword) await this.persistPhrase(walletPassword, entry, net.chainId, phrase);
      return entry;
    } finally {
      wipe(derived.owner); wipe(derived.active); wipe(derived.memo);
    }
  }

  async importWif(wif: string, walletPassword?: string): Promise<AccountMeta[]> {
    this.requireUnlocked();
    const meta = await this.getMeta();
    const net = NETWORKS[meta.network];
    const client = await this.client(meta.network);
    const priv = wifToPrivateKey(wif);
    try {
      const pub = publicKeyToString(publicKeyFromPrivate(priv), net.prefix);
      const refs = (await client.getKeyReferences([pub]))[0] ?? [];
      const ids = [...new Set(refs)];
      if (!ids.length) throw new Error('该私钥没有关联任何链上账户');
      const accounts = await client.getObjects(ids);
      const added: AccountMeta[] = [];
      for (const acc of accounts) {
        if (!acc) continue;
        const roles = rolesMatching(acc, pub);
        if (!roles.length) continue;
        assertWritableImportKeys(roles.map((role) => ({ role })), false, walletPassword);
        added.push(await this.addAccount(meta.network, acc, roles.map((role) => ({ role, priv })), false, walletPassword));
      }
      if (!added.length) throw new Error('该私钥不是任何账户的 owner/active/memo 密钥');
      return added;
    } finally {
      wipe(priv);
    }
  }

  async lookupBrainKey(phrase: string): Promise<BrainKeyHit[]> {
    this.requireUnlocked();
    const meta = await this.getMeta();
    const net = NETWORKS[meta.network];
    const client = await this.client(meta.network);
    const derived = await deriveBrainKeySet(phrase);
    try {
      const pubs = derived.map((k) => publicKeyToString(publicKeyFromPrivate(k.priv), net.prefix));
      const unique = [...new Set(pubs)];
      const refs = await client.getKeyReferences(unique);
      const ids = [...new Set(refs.flat().filter(Boolean))];
      if (!ids.length) throw new Error('该助记词没有关联任何链上账户');
      const accounts = await client.getObjects(ids);
      const hits: BrainKeyHit[] = [];
      for (const acc of accounts) {
        if (!acc) continue;
        const roles = new Set<KeyRole>();
        for (const pub of unique) for (const r of rolesMatching(acc, pub)) roles.add(r);
        if (roles.size) hits.push({ id: acc.id, name: acc.name, roles: [...roles] });
      }
      if (!hits.length) throw new Error('该助记词不是任何账户的密钥');
      return hits;
    } finally {
      for (const k of derived) wipe(k.priv);
    }
  }

  async importBrainKey(phrase: string, accountId: string, walletPassword?: string): Promise<AccountMeta> {
    this.requireUnlocked();
    const meta = await this.getMeta();
    const net = NETWORKS[meta.network];
    const client = await this.client(meta.network);
    const [acc] = await client.getObjects([accountId]);
    if (!acc) throw new Error('链上不存在该账户');
    const derived = await deriveBrainKeySet(phrase);
    try {
      const keys: { role: KeyRole; priv: Uint8Array }[] = [];
      const have = new Set<string>();
      for (const k of derived) {
        const pub = publicKeyToString(publicKeyFromPrivate(k.priv), net.prefix);
        for (const role of rolesMatching(acc, pub)) {
          const sig = role + ':' + pub;
          if (have.has(sig)) continue;
          have.add(sig);
          keys.push({ role, priv: k.priv });
        }
      }
      if (!keys.some((k) => k.role === 'active' || k.role === 'owner')) throw new Error('该助记词与所选账户的权限不匹配');
      assertWritableImportKeys(keys, false, walletPassword);
      return await this.addAccount(meta.network, acc, keys, false, walletPassword);
    } finally {
      for (const k of derived) wipe(k.priv);
    }
  }

  async addWatchOnly(name: string): Promise<AccountMeta> {
    this.requireUnlocked();
    const meta = await this.getMeta();
    const client = await this.client(meta.network);
    const acc = await client.getAccountByName(name.trim().toLowerCase());
    if (!acc) throw new Error('链上不存在该账户');
    return this.addAccount(meta.network, acc, [], true);
  }

  async selectAccount(id: string): Promise<void> {
    const meta = await this.getMeta();
    if (!meta.accounts.some((a) => a.id === id && a.network === meta.network)) throw new Error('账户不存在');
    meta.selected[meta.network] = id;
    await this.setMeta(meta);
    this.emit();
  }

  async removeAccount(id: string): Promise<void> {
    this.requireUnlocked();
    const meta = await this.getMeta();
    const net = NETWORKS[meta.network];
    await this.withVault(async (data) => {
      data.accounts = data.accounts.filter((a) => !(a.id === id && a.chainId === net.chainId));
      await this.saveVault(data);
    });
    meta.accounts = meta.accounts.filter((a) => !(a.id === id && a.network === meta.network));
    if (meta.selected[meta.network] === id) meta.selected[meta.network] = meta.accounts.find((a) => a.network === meta.network)?.id;
    await this.setMeta(meta);
    this.emit();
  }

  async getBalances(accountId?: string): Promise<BalanceView[]> {
    const meta = await this.getMeta();
    const id = accountId ?? meta.selected[meta.network];
    if (!id) return [];
    const client = await this.client(meta.network);
    const bals = await client.getAccountBalances(id);
    const ids = [...new Set(bals.map((b) => b.asset_id))];
    const assets = ids.length ? await client.getObjects(ids) : [];
    const byId = new Map(assets.filter(Boolean).map((a: any) => [a.id, a]));
    return bals
      .map((b) => ({
        asset_id: b.asset_id,
        amount: String(b.amount),
        symbol: byId.get(b.asset_id)?.symbol ?? b.asset_id,
        precision: byId.get(b.asset_id)?.precision ?? 0,
      }))
      .sort((a, b) => (a.asset_id === '1.3.0' ? -1 : b.asset_id === '1.3.0' ? 1 : a.symbol.localeCompare(b.symbol)));
  }

  async lookupAccount(name: string): Promise<{ id: string; name: string } | null> {
    const meta = await this.getMeta();
    const client = await this.client(meta.network);
    const acc = await client.getAccountByName(name.trim().toLowerCase());
    return acc ? { id: acc.id, name: acc.name } : null;
  }

  async suggestAccounts(prefix: string): Promise<{ id: string; name: string }[]> {
    if (prefix.trim().length < 1) return [];
    const meta = await this.getMeta();
    const client = await this.client(meta.network);
    const rows = await client.lookupAccounts(prefix.trim().toLowerCase(), 8);
    return rows.map(([name, id]) => ({ id, name }));
  }

  async previewTransfer(input: { to: string; assetId: string; amount: string; memo?: string }): Promise<{ feeText: string; toId: string; toName: string; amountRaw: string; precision: number; symbol: string }> {
    this.requireUnlocked();
    const prepared = await this.prepareTransfer(input);
    return {
      feeText: prepared.feeText,
      toId: prepared.toId,
      toName: prepared.toName,
      amountRaw: prepared.amountRaw,
      precision: prepared.precision,
      symbol: prepared.symbol,
    };
  }

  async sendTransfer(input: { to: string; assetId: string; amount: string; memo?: string }): Promise<{ txid: string }> {
    this.requireUnlocked();
    const prepared = await this.prepareTransfer(input);
    const signed = await this.signAndMaybeBroadcast(prepared.bytes, prepared.tx, true);
    return { txid: signed.txid };
  }

  async getHistory(accountId?: string): Promise<HistoryRow[]> {
    const meta = await this.getMeta();
    const id = accountId ?? meta.selected[meta.network];
    if (!id) return [];
    const settings = await this.getSettings();
    const client = await this.client(meta.network);
    const page = await fetchHistory(
      { esUrl: settings.networks[meta.network].es, call: (api, m, p) => client.call(api, m, p) },
      { accountId: id, limit: 30 },
    );
    const accountIds = new Set<string>();
    const assetIds = new Set<string>();
    for (const it of page.items) {
      const d = it.op[1] ?? {};
      for (const k of ['from', 'to', 'from_account', 'to_account', 'issuer']) if (typeof d[k] === 'string') accountIds.add(d[k]);
      const amt = d.amount;
      if (amt && typeof amt === 'object' && typeof amt.asset_id === 'string') assetIds.add(amt.asset_id);
    }
    const [accs, assets] = await Promise.all([
      accountIds.size ? client.getObjects([...accountIds]) : Promise.resolve([]),
      assetIds.size ? client.getObjects([...assetIds]) : Promise.resolve([]),
    ]);
    const accounts: Record<string, string> = {};
    accs.forEach((a: any, i: number) => { if (a?.name) accounts[[...accountIds][i]!] = a.name; });
    const assetMap: Record<string, { symbol: string; precision: number }> = {};
    assets.forEach((a: any, i: number) => { if (a) assetMap[[...assetIds][i]!] = { symbol: a.symbol, precision: a.precision }; });
    const lang = settings.preferences.language;
    return page.items.map((it) => {
      let summary = `操作 #${it.op[0]}`;
      try {
        summary = describeOperation(it.op as Operation, 0, { accounts, assets: assetMap, myAccounts: [id], lang }).summary;
      } catch { /* keep fallback */ }
      const d = it.op[1] ?? {};
      const from = d.from ?? d.from_account;
      const to = d.to ?? d.to_account;
      const direction = from && to ? (from === id && to === id ? 'self' : to === id ? 'in' : from === id ? 'out' : undefined) : undefined;
      return { id: it.id, time: it.time, summary, brief: summary, direction, opId: it.op[0] };
    });
  }

  async getContacts(): Promise<Contact[]> {
    return jsonGet<Contact[]>(await this.store.get('contacts'), []);
  }

  async saveContact(contact: Contact): Promise<void> {
    const list = await this.getContacts();
    const next = [...list.filter((c) => c.name !== contact.name), contact];
    await this.store.set('contacts', JSON.stringify(next));
  }

  async getPermissions(): Promise<Permissions> {
    return jsonGet<Permissions>(await this.store.get('permissions'), {});
  }

  async revokeOrigin(origin: string): Promise<void> {
    const perms = await this.getPermissions();
    delete perms[origin];
    await this.store.set('permissions', JSON.stringify(perms));
    this.emit();
  }

  async permittedAccounts(origin: string): Promise<AccountMeta[]> {
    const meta = await this.getMeta();
    const ids = (await this.getPermissions())[origin]?.[meta.network] ?? [];
    return meta.accounts.filter((a) => a.network === meta.network && ids.includes(a.id));
  }

  async handleDapp(origin: string, method: string, params: any): Promise<unknown> {
    this.touch();
    const meta = await this.getMeta();
    const n = meta.network;
    switch (method) {
      case 'bts_chainId': {
        const settings = await this.getSettings();
        const node = this.clientOrNull(n)?.connectedUrl ?? settings.networks[n].active;
        return node ? { chainId: NETWORKS[n].chainId, network: n, node } : { chainId: NETWORKS[n].chainId, network: n };
      }
      case 'bts_accounts':
        return this.sessionKey ? (await this.permittedAccounts(origin)).map((a) => ({ id: a.id, name: a.name })) : [];
      case 'bts_requestAccounts': {
        if (!this.sessionKey) throw new Error('钱包已锁定');
        const existing = await this.permittedAccounts(origin);
        if (existing.length) return existing.map((a) => ({ id: a.id, name: a.name }));
        return this.askApproval({
          id: crypto.randomUUID(),
          kind: 'connect',
          origin,
          network: n,
        }, async () => {
          const snap = await this.snapshot();
          const ids = snap.accounts.filter((a) => !a.watchOnly).map((a) => a.id);
          if (!ids.length) throw new Error('钱包中没有可授权账户');
          const perms = await this.getPermissions();
          perms[origin] = { ...(perms[origin] ?? {}), [n]: ids };
          await this.store.set('permissions', JSON.stringify(perms));
          this.emit();
          return (await this.permittedAccounts(origin)).map((a) => ({ id: a.id, name: a.name }));
        });
      }
      case 'bts_signTransaction':
      case 'bts_signAndBroadcast': {
        if (!this.sessionKey) throw new Error('钱包已锁定');
        const allowed = await this.permittedAccounts(origin);
        if (!allowed.length) throw new Error('未授权:请先调用 bts_requestAccounts');
        const built = await this.buildDappTx(params);
        const summaries = await this.summariesOf(built.tx.operations);
        const feeText = this.feeTextOf(built.tx.operations);
        const req = mergeAuthorities(built.tx.operations.map(requiredAuthorities));
        return this.askApproval({
          id: crypto.randomUUID(),
          kind: 'sign',
          origin,
          network: n,
          summaries,
          feeText,
          broadcast: method === 'bts_signAndBroadcast',
          requiresOwner: req.owner.length > 0,
          accountName: allowed[0]?.name,
          accountId: allowed[0]?.id,
        }, async (ownerPassword) => {
          const signed = await this.signAndMaybeBroadcast(built.bytes, built.tx, method === 'bts_signAndBroadcast', ownerPassword, built.existingSignatures);
          return method === 'bts_signAndBroadcast'
            ? { txid: signed.txid, signed_transaction: signed.signed, broadcasted: true }
            : signed.signed;
        });
      }
      case 'bts_signMessage': {
        if (!this.sessionKey) throw new Error('钱包已锁定');
        const allowed = await this.permittedAccounts(origin);
        const prepared = beginSignMessageRequest({
          params,
          permitted: allowed.map((a) => ({ id: a.id, name: a.name })),
          walletAccounts: meta.accounts.filter((a) => a.network === n).map((a) => ({ id: a.id, name: a.name, watchOnly: a.watchOnly })),
          chainIds: [NETWORKS.mainnet.chainId, NETWORKS.testnet.chainId],
        });
        return this.askApproval({
          id: crypto.randomUUID(),
          kind: 'message',
          origin,
          network: n,
          accountId: prepared.account.id,
          accountName: prepared.account.name,
          summaries: ['签名消息'],
          messageText: prepared.text ?? prepared.raw,
        }, async () => {
          const client = await this.client(n);
          const [chainAcc] = await client.getObjects([prepared.account.id]);
          const memoPub = chainAcc?.options?.memo_key;
          if (!memoPub) throw new Error('链上账户没有备注公钥');
          const keys = await this.mainKeys(prepared.account.id);
          const priv = findMemoPrivateKey(keys.map((k) => ({ role: k.role, privHex: k.priv })), memoPub, NETWORKS[n].prefix);
          if (!priv) throw new Error('本钱包没有该账户的备注私钥');
          try {
            return {
              account: prepared.account,
              role: 'memo',
              pubkey: memoPub,
              encoding: prepared.encoding,
              message: prepared.raw,
              bytes: bytesToHex(prepared.bytes),
              signature: signMessageBytes(prepared.bytes, priv),
            };
          } finally {
            wipe(priv);
          }
        });
      }
      default:
        throw new Error(`不支持的方法: ${method}`);
    }
  }

  async approvePending(ownerPassword?: string): Promise<void> {
    if (!this.pending) return;
    const job = this.pending;
    this.pending = null;
    this.emit();
    try {
      job.resolve(await job.run(ownerPassword));
    } catch (e) {
      job.reject(e as Error);
    }
  }

  rejectPending(): void {
    if (!this.pending) return;
    const job = this.pending;
    this.pending = null;
    this.emit();
    job.reject(new Error('用户拒绝了请求'));
  }

  async revealBackup(accountId: string, password: string): Promise<string | null> {
    const rec = await this.getPhraseVault();
    if (!rec) return null;
    const data = await readPhraseRecord(password, rec);
    const meta = await this.getMeta();
    const acc = meta.accounts.find((a) => a.id === accountId);
    if (!acc) return null;
    return data.phrases.find((p) => p.id === accountId && p.chainId === NETWORKS[acc.network].chainId)?.phrase ?? null;
  }

  async revealKeys(accountId: string, password: string): Promise<{ role: string; wif: string }[]> {
    const blob = await this.getVaultBlob();
    if (!blob) throw new Error('钱包未创建');
    const { key, data } = await unlockVault(password, blob);
    wipe(key);
    const meta = await this.getMeta();
    const accMeta = meta.accounts.find((a) => a.id === accountId);
    if (!accMeta) throw new Error('账户不存在');
    const chainId = NETWORKS[accMeta.network].chainId;
    const acc = data.accounts.find((a) => a.id === accountId && a.chainId === chainId);
    const out = (acc?.keys ?? []).map((k) => ({ role: k.role, wif: privateKeyToWif(hexToBytes(k.priv)) }));
    const ownerRec = await this.getOwnerVault();
    if (ownerRec) {
      try {
        const owner = await unlockOwnerRecord(password, ownerRec);
        const oacc = owner.data.accounts.find((a) => a.id === accountId && a.chainId === chainId);
        for (const k of oacc?.keys ?? []) out.push({ role: 'owner', wif: privateKeyToWif(hexToBytes(k.priv)) });
      } catch { /* owner vault may use same password; ignore mismatch */ }
    }
    return out;
  }

  async enableBiometricFlag(on: boolean): Promise<void> {
    if (on) await this.store.set('biometric', '1');
    else await this.store.remove('biometric');
    this.emit();
  }

  // ---------- internals ----------

  private requireUnlocked() {
    if (!this.sessionKey) throw new Error('钱包已锁定');
  }

  private holdSession(key: Uint8Array, minutes: number) {
    if (this.sessionKey) wipe(this.sessionKey);
    this.sessionKey = key;
    this.armLock(minutes);
  }

  private armLock(minutes: number) {
    if (this.lockTimer) clearTimeout(this.lockTimer);
    this.lockTimer = setTimeout(() => this.lock(), Math.max(1, minutes) * 60_000);
  }

  private async getVaultBlob(): Promise<VaultBlob | null> {
    return jsonGet<VaultBlob | null>(await this.store.get('vault'), null);
  }

  private async getOwnerVault(): Promise<OwnerVaultRecord | null> {
    return jsonGet<OwnerVaultRecord | null>(await this.store.get('ownerVault'), null);
  }

  private async getPhraseVault(): Promise<PhraseVaultRecord | null> {
    return jsonGet<PhraseVaultRecord | null>(await this.store.get('phraseVault'), null);
  }

  async getMeta(): Promise<MobileMeta> {
    return { ...DEFAULT_META, ...jsonGet<Partial<MobileMeta>>(await this.store.get('meta'), {}) };
  }

  private async setMeta(meta: MobileMeta) {
    await this.store.set('meta', JSON.stringify(meta));
  }

  async getSettings(): Promise<Settings> {
    return normalizeSettings(jsonGet(await this.store.get('settings'), defaultSettings()));
  }

  private clientOrNull(n: NetworkId): ChainPort | null {
    return this.clients.get(n) ?? null;
  }

  private async client(n: NetworkId): Promise<ChainPort> {
    let c = this.clients.get(n);
    const settings = await this.getSettings();
    const nodes = settings.networks[n].nodes.filter((x) => x).map((x) => x.url).filter((url) => !isLoopbackNode(url));
    const configured = settings.networks[n].active;
    const active = configured && !isLoopbackNode(configured) ? configured : (nodes[0] ?? null);
    const ordered = active ? [active, ...nodes.filter((u) => u !== active)] : nodes;
    if (!c) {
      c = this.chainFactory(n, ordered);
      this.clients.set(n, c);
    } else {
      c.setNodes(ordered);
    }
    await c.connect(active);
    return c;
  }

  private async withVault<T>(fn: (data: VaultData) => Promise<T> | T): Promise<T> {
    this.requireUnlocked();
    const blob = await this.getVaultBlob();
    if (!blob || !this.sessionKey) throw new Error('钱包已锁定');
    const data = await decryptVault(blob, this.sessionKey);
    return fn(data);
  }

  private async saveVault(data: VaultData) {
    const blob = await this.getVaultBlob();
    if (!blob || !this.sessionKey) throw new Error('钱包已锁定');
    await this.store.set('vault', JSON.stringify(await encryptVault(data, this.sessionKey, blob.kdf)));
  }

  private async addAccount(
    network: NetworkId,
    chainAccount: any,
    keys: { role: KeyRole; priv: Uint8Array }[],
    watchOnly: boolean,
    walletPassword?: string,
  ): Promise<AccountMeta> {
    const net = NETWORKS[network];
    const pubs = keys.map((k) => ({ role: k.role, pub: publicKeyToString(publicKeyFromPrivate(k.priv), net.prefix) }));
    if (!watchOnly) {
      const ownerKeys = keys.filter((k) => k.role === 'owner');
      const rest = keys.filter((k) => k.role !== 'owner');
      if (ownerKeys.length && walletPassword) {
        const rec = await this.getOwnerVault();
        const existing = rec ? (await unlockOwnerRecord(walletPassword, rec)).data : { accounts: [] };
        const add: VaultData = {
          accounts: [{
            id: chainAccount.id,
            name: chainAccount.name,
            chainId: net.chainId,
            keys: ownerKeys.map((k) => ({
              role: 'owner' as const,
              priv: bytesToHex(k.priv),
              pub: publicKeyToString(publicKeyFromPrivate(k.priv), net.prefix),
            })),
          }],
        };
        const next = rec ? await writeOwnerRecord(walletPassword, rec, mergeOwnerData(existing, add)) : await createOwnerRecord(walletPassword, add);
        await this.store.set('ownerVault', JSON.stringify(next));
      }
      if (rest.length) {
        await this.withVault(async (data) => {
          let acc = data.accounts.find((a) => a.id === chainAccount.id && a.chainId === net.chainId);
          if (!acc) {
            acc = { id: chainAccount.id, name: chainAccount.name, chainId: net.chainId, keys: [] };
            data.accounts.push(acc);
          }
          for (const k of rest) {
            const pub = publicKeyToString(publicKeyFromPrivate(k.priv), net.prefix);
            if (!acc.keys.some((x) => x.pub === pub && x.role === k.role)) {
              acc.keys.push({ role: k.role, priv: bytesToHex(k.priv), pub });
            }
          }
          await this.saveVault(data);
        });
      }
    }
    const meta = await this.getMeta();
    let entry = meta.accounts.find((a) => a.id === chainAccount.id && a.network === network);
    if (!entry) {
      entry = {
        id: chainAccount.id,
        name: chainAccount.name,
        network,
        watchOnly,
        pubs: [],
        label: `Account ${meta.accounts.filter((a) => a.network === network).length + 1}`,
      };
      meta.accounts.push(entry);
    }
    entry.watchOnly = entry.watchOnly && watchOnly ? true : watchOnly && !entry.pubs.length;
    if (!watchOnly) entry.watchOnly = false;
    for (const p of pubs) if (!entry.pubs.some((x) => x.pub === p.pub && x.role === p.role)) entry.pubs.push(p);
    const ownerRec = await this.getOwnerVault();
    entry.hasOwnerKey = !!ownerRec?.index.some((x) => x.id === entry!.id && x.chainId === net.chainId);
    entry.hasBackupPhrase = hasPhraseIn((await this.getPhraseVault())?.index, entry.id, net.chainId);
    meta.selected[network] = entry.id;
    await this.setMeta(meta);
    this.emit();
    return entry;
  }

  private async persistPhrase(password: string, account: { id: string; name: string }, chainId: string, phrase: string) {
    const rec = await this.getPhraseVault();
    const data = rec ? await readPhraseRecord(password, rec) : { phrases: [] };
    const next = upsertPhrase(data, { id: account.id, name: account.name, chainId, phrase });
    const written = rec ? await writePhraseRecord(password, rec, next) : await createPhraseRecord(password, next);
    await this.store.set('phraseVault', JSON.stringify(written));
  }

  private async mainKeys(accountId: string): Promise<VaultKey[]> {
    const meta = await this.getMeta();
    const chainId = NETWORKS[meta.network].chainId;
    return this.withVault((data) => data.accounts.find((a) => a.id === accountId && a.chainId === chainId)?.keys ?? []);
  }

  private async prepareTransfer(input: { to: string; assetId: string; amount: string; memo?: string }) {
    const meta = await this.getMeta();
    const fromId = meta.selected[meta.network];
    if (!fromId) throw new Error('请先选择账户');
    const from = meta.accounts.find((a) => a.id === fromId);
    if (!from || from.watchOnly) throw new Error('观察账户不能转账');
    const client = await this.client(meta.network);
    const toAcc = await client.getAccountByName(input.to.trim().toLowerCase());
    if (!toAcc) throw new Error('收款账户不存在');
    const [asset] = await client.getObjects([input.assetId]);
    if (!asset) throw new Error('资产不存在');
    const amountRaw = parseAmount(input.amount, asset.precision).toString();
    const opData: Record<string, unknown> = {
      fee: { amount: 0, asset_id: '1.3.0' },
      from: fromId,
      to: toAcc.id,
      amount: { amount: amountRaw, asset_id: asset.id },
    };
    if (input.memo?.trim()) {
      const fromMemo = from.pubs.find((p) => p.role === 'memo')?.pub;
      const toMemo = toAcc.options?.memo_key;
      if (!fromMemo || !toMemo) throw new Error('缺少备注公钥');
      const keys = await this.mainKeys(fromId);
      const memoKey = keys.find((k) => k.role === 'memo') ?? keys.find((k) => k.role === 'active');
      if (!memoKey) throw new Error('没有备注私钥');
      const nonce = String(BigInt('0x' + bytesToHex(crypto.getRandomValues(new Uint8Array(8)))));
      const cipher = await encryptMemo(hexToBytes(memoKey.priv), parsePublicKey(toMemo).bytes, nonce, input.memo.trim());
      opData.memo = { from: fromMemo, to: toMemo, nonce, message: bytesToHex(cipher) };
    }
    const operations: Operation[] = [[0, opData]];
    const built = await this.buildTransaction(operations);
    const fee = built.tx.operations[0]![1].fee as { amount: string; asset_id: string };
    const [feeAsset] = fee.asset_id === asset.id ? [asset] : await client.getObjects([fee.asset_id]);
    return {
      ...built,
      toId: toAcc.id as string,
      toName: toAcc.name as string,
      amountRaw,
      precision: asset.precision as number,
      symbol: asset.symbol as string,
      feeText: `${formatAmount(fee.amount, feeAsset?.precision ?? 5)} ${feeAsset?.symbol ?? 'BTS'}`,
    };
  }

  private async buildTransaction(operations: Operation[]): Promise<{ tx: Transaction; bytes: Uint8Array }> {
    const meta = await this.getMeta();
    const client = await this.client(meta.network);
    assertSignable(operations);
    for (const o of operations) {
      if (!o[1].fee) o[1].fee = { amount: 0, asset_id: '1.3.0' };
    }
    const fees = await client.getRequiredFees(operations, '1.3.0');
    operations.forEach((o, i) => {
      const row = fees[i];
      const top = Array.isArray(row) ? row[0] : row;
      o[1].fee = { amount: String(top.amount), asset_id: top.asset_id };
    });
    const dgp = await client.getDynamicGlobalProperties();
    const headId = hexToBytes(dgp.head_block_id);
    const ref_block_prefix = new DataView(headId.buffer, headId.byteOffset + 4, 4).getUint32(0, true);
    const headTime = Date.parse(dgp.time + 'Z');
    const expiration = new Date(headTime + 10 * 60 * 1000).toISOString().slice(0, 19);
    const tx: Transaction = { ref_block_num: dgp.head_block_number & 0xffff, ref_block_prefix, expiration, operations, extensions: [] };
    return { tx, bytes: serializeTransaction(tx) };
  }

  private async buildDappTx(params: any): Promise<{ tx: Transaction; bytes: Uint8Array; existingSignatures: string[] }> {
    const meta = await this.getMeta();
    const prefix = NETWORKS[meta.network].prefix;
    if (params?.transaction) {
      const raw = params.transaction;
      const operations = normalizeOperations(raw.operations);
      const tx: Transaction = {
        ref_block_num: Number(raw.ref_block_num),
        ref_block_prefix: Number(raw.ref_block_prefix),
        expiration: String(raw.expiration).replace(/Z$/, ''),
        operations,
        extensions: Array.isArray(raw.extensions) ? raw.extensions : [],
      };
      const bytes = serializeTransaction(tx);
      deserializeTransaction(bytes, prefix);
      await this.assertGuards(tx);
      return { tx: deserializeTransaction(bytes, prefix), bytes, existingSignatures: Array.isArray(raw.signatures) ? raw.signatures : [] };
    }
    const operations = normalizeOperations(params?.operations ?? params);
    await this.encryptStringMemos(operations);
    const built = await this.buildTransaction(operations);
    return { ...built, existingSignatures: [] };
  }

  private async encryptStringMemos(operations: Operation[]) {
    const meta = await this.getMeta();
    const client = await this.client(meta.network);
    for (const op of operations) {
      const memo = (op[1] as any).memo;
      if (typeof memo !== 'string' || !memo) continue;
      const fromId = String((op[1] as any).from ?? '');
      const toId = String((op[1] as any).to ?? '');
      const [fromAcc, toAcc] = await client.getObjects([fromId, toId]);
      const keys = await this.mainKeys(fromId);
      const memoKey = keys.find((k) => k.role === 'memo') ?? keys.find((k) => k.role === 'active');
      if (!memoKey || !fromAcc?.options?.memo_key || !toAcc?.options?.memo_key) throw new Error('无法加密备注');
      const nonce = String(BigInt('0x' + bytesToHex(crypto.getRandomValues(new Uint8Array(8)))));
      const cipher = await encryptMemo(hexToBytes(memoKey.priv), parsePublicKey(toAcc.options.memo_key).bytes, nonce, memo);
      (op[1] as any).memo = { from: fromAcc.options.memo_key, to: toAcc.options.memo_key, nonce, message: bytesToHex(cipher) };
    }
  }

  private async assertGuards(tx: { expiration: string }) {
    const meta = await this.getMeta();
    const client = await this.client(meta.network);
    const dgp = await client.getDynamicGlobalProperties();
    assertChainId(NETWORKS[meta.network].chainId, NETWORKS[meta.network].chainId);
    assertTxTiming(tx.expiration, dgp.time);
  }

  private async signAndMaybeBroadcast(
    bytes: Uint8Array,
    tx: Transaction,
    broadcast: boolean,
    ownerPassword?: string,
    existing: string[] = [],
  ): Promise<{ signed: Transaction; txid: string }> {
    await this.assertGuards(tx);
    const meta = await this.getMeta();
    const req = mergeAuthorities(tx.operations.map(requiredAuthorities));
    const privs: Uint8Array[] = [];
    try {
      const needed = [...new Set([...req.active, ...req.owner])];
      for (const id of needed) {
        const keys = await this.mainKeys(id);
        const active = keys.find((k) => k.role === 'active');
        if (active) privs.push(hexToBytes(active.priv));
      }
      if (req.owner.length) {
        if (!ownerPassword) throw new Error('该操作需要 owner 权限，请输入钱包密码');
        const rec = await this.getOwnerVault();
        if (!rec) throw new Error('钱包中没有 owner 私钥');
        const owner = await unlockOwnerRecord(ownerPassword, rec);
        const chainId = NETWORKS[meta.network].chainId;
        for (const id of req.owner) {
          const k = owner.data.accounts.find((a) => a.id === id && a.chainId === chainId)?.keys.find((x) => x.role === 'owner');
          if (k) privs.push(hexToBytes(k.priv));
        }
      }
      if (!privs.length) throw new Error('没有可用于签名的私钥');
      const added = signTransactionBytes(NETWORKS[meta.network].chainId, bytes, privs);
      const signed = buildSignedJson(tx, [...existing, ...added]);
      if (broadcast) {
        const client = await this.client(meta.network);
        await client.broadcastTransaction(signed);
      }
      return { signed, txid: transactionId(bytes) };
    } finally {
      for (const p of privs) wipe(p);
    }
  }

  private async summariesOf(ops: Operation[]): Promise<string[]> {
    const meta = await this.getMeta();
    const lang = (await this.getSettings()).preferences.language;
    const ids = new Set<string>();
    const assets = new Set<string>();
    for (const op of ops) {
      const d = op[1] as any;
      for (const k of ['from', 'to', 'fee_paying_account', 'account']) if (typeof d[k] === 'string') ids.add(d[k]);
      if (d.amount?.asset_id) assets.add(d.amount.asset_id);
      if (d.fee?.asset_id) assets.add(d.fee.asset_id);
    }
    const client = await this.client(meta.network);
    const [accs, assetObjs] = await Promise.all([
      ids.size ? client.getObjects([...ids]) : Promise.resolve([]),
      assets.size ? client.getObjects([...assets]) : Promise.resolve([]),
    ]);
    const accountMap: Record<string, string> = {};
    accs.forEach((a: any, i: number) => { if (a?.name) accountMap[[...ids][i]!] = a.name; });
    const assetMap: Record<string, { symbol: string; precision: number }> = {};
    assetObjs.forEach((a: any, i: number) => { if (a) assetMap[[...assets][i]!] = { symbol: a.symbol, precision: a.precision }; });
    return ops.map((op, i) => {
      try {
        return describeOperation(op, i, { accounts: accountMap, assets: assetMap, myAccounts: meta.accounts.map((a) => a.id), lang }).summary;
      } catch {
        return `操作 #${op[0]}`;
      }
    });
  }

  private feeTextOf(ops: Operation[]): string {
    const fee = ops[0]?.[1]?.fee as { amount?: string; asset_id?: string } | undefined;
    if (!fee) return '';
    return `${fee.amount ?? '0'} ${fee.asset_id ?? '1.3.0'}`;
  }

  private askApproval(view: ApprovalRequest, run: (ownerPassword?: string) => Promise<unknown>): Promise<unknown> {
    if (this.pending) this.rejectPending();
    return new Promise((resolve, reject) => {
      this.pending = { view, resolve, reject, run };
      this.emit();
    });
  }
}
