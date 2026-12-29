import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertWritableImportKeys, NO_WRITABLE_IMPORT_KEYS, OWNER_ONLY_NEEDS_WALLET_PASSWORD } from '../src/lib/import-keys';
import { CONTENT_SETTINGS_TYPE, contentSettingsView } from '../src/lib/content-settings';
import { MIN_NEW_PASSWORD_LENGTH } from '../src/lib/password';
import { withStorageWriteLock } from '../src/background/storage-lock';
import {
  PASSWORD_COOLDOWN_MS, PASSWORD_LIMIT_KEY, assertPasswordAttemptAllowed, notePasswordFailure,
  notePasswordSuccess, passwordCooldownMs, withPasswordAttempt,
} from '../src/background/password-limit';
import { createVault, unlockVault } from '../src/lib/vault';
import { assertHighRiskConfirm, HIGH_RISK_NAME_REQUIRED, transactionIsHighRisk } from '../src/lib/sign-confirm';
import { assertSwapRouteConfirm, SWAP_HIGH_IMPACT_REQUIRED, SWAP_UNVERIFIED_REQUIRED } from '../src/lib/swap-guard';
import { assessSuppliedFees, FEE_HARD_RATIO, FEE_HIGH_RATIO, FEE_REJECT_MESSAGE, pairRequiredFees } from '../src/lib/fee-guard';
import { parseIncomingTransaction } from '../src/lib/incoming-tx';
import { MAX_OPS_PER_LEVEL, normalizeOperations, OPS_BY_NAME } from '../src/lib/ops';
import { PRICE_IMPACT_HIGH_BPS } from '../src/lib/swap';
import { frozenSwapSubmit, freezeSwapQuote } from '../src/lib/swap-confirm';
import type { SwapRouteView } from '../src/lib/messages';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

type Bag = Record<string, unknown>;
let sessionData: Bag;

function installSessionChrome() {
  sessionData = {};
  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      session: {
        async get(keys?: string | string[]) {
          const ks = keys === undefined ? Object.keys(sessionData) : Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(ks.filter((k) => k in sessionData).map((k) => [k, structuredClone(sessionData[k])]));
        },
        async set(o: Bag) { Object.assign(sessionData, structuredClone(o)); },
        async remove(keys: string | string[]) { for (const k of Array.isArray(keys) ? keys : [keys]) delete sessionData[k]; },
      },
    },
  };
}

describe('P1-1 storage.local TRUSTED_CONTEXTS', () => {
  it('restricts chrome.storage.local to trusted contexts at worker start', async () => {
    const bg = read('src/background/index.ts');
    expect(bg).toContain("chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })");
    expect(bg).toContain("chrome.storage.session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })");
    expect(bg).toMatch(/try \{\s*void chrome\.storage\.local\.setAccessLevel/);

    const calls: { area: string; accessLevel: string }[] = [];
    const area = (name: string) => ({
      setAccessLevel: async ({ accessLevel }: { accessLevel: string }) => { calls.push({ area: name, accessLevel }); },
    });
    (globalThis as unknown as { chrome: unknown }).chrome = { storage: { session: area('session'), local: area('local') } };
    try {
      await chrome.storage.session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
    } catch { /* Firefox / tests */ }
    try {
      await chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
    } catch { /* Firefox / tests */ }
    expect(calls).toEqual([
      { area: 'session', accessLevel: 'TRUSTED_CONTEXTS' },
      { area: 'local', accessLevel: 'TRUSTED_CONTEXTS' },
    ]);
  });

  it('lets contentscript read language through a background message, never storage.local', () => {
    const cs = read('src/content/contentscript.ts');
    expect(cs).not.toMatch(/chrome\.storage\.local\s*\./);
    expect(cs).toContain('CONTENT_SETTINGS_TYPE');
    expect(cs).toContain('chrome.runtime.sendMessage');
    expect(cs).toContain('disconnectError');
    const bg = read('src/background/index.ts');
    const handler = bg.slice(bg.indexOf('chrome.runtime.onMessage.addListener'), bg.indexOf('if (!isExtensionPage(sender))'));
    expect(handler).toContain('CONTENT_SETTINGS_TYPE');
    expect(handler).toContain('contentSettingsView');
    expect(handler).not.toMatch(/\btouch\s*\(/);
    expect(handler).not.toMatch(/getVaultBlob|getOwnerVault|getPhraseVault|getPermissions|getMeta/);
    expect(contentSettingsView({ language: 'en', theme: 'dark' })).toEqual({ language: 'en', theme: 'dark' });
    expect(contentSettingsView({ language: 'zh' })).toEqual({ language: 'zh', theme: 'system' });
    expect(CONTENT_SETTINGS_TYPE).toBe('bts-wallet:content-settings');
    const view = contentSettingsView({ language: 'en', theme: 'dark' }) as Record<string, unknown>;
    expect(Object.keys(view).sort()).toEqual(['language', 'theme']);
  });
});

describe('P1-4 owner-only import requires the wallet password', () => {
  it('refuses a non-watch import that would store no private key', () => {
    expect(() => assertWritableImportKeys([{ role: 'owner' }], false)).toThrow(OWNER_ONLY_NEEDS_WALLET_PASSWORD);
    expect(() => assertWritableImportKeys([{ role: 'owner' }], false, '')).toThrow(OWNER_ONLY_NEEDS_WALLET_PASSWORD);
    expect(() => assertWritableImportKeys([], false, 'wallet-password')).toThrow(NO_WRITABLE_IMPORT_KEYS);
    expect(() => assertWritableImportKeys([{ role: 'owner' }], false, 'wallet-password')).not.toThrow();
    expect(() => assertWritableImportKeys([{ role: 'active' }], false)).not.toThrow();
    expect(() => assertWritableImportKeys([{ role: 'memo' }], false)).not.toThrow();
    expect(() => assertWritableImportKeys([], true)).not.toThrow();
  });

  it('is enforced on every non-watch import path and explained in the import form', () => {
    const bg = read('src/background/index.ts');
    const add = bg.slice(bg.indexOf('async function addAccountToWallet('), bg.indexOf('function rolesMatching('));
    expect(add).toContain('assertWritableImportKeys(keys, watchOnly, walletPassword)');
    expect(bg).toContain("assertWritableImportKeys(keys, false, walletPassword)");
    expect(bg).toContain('assertWritableImportKeys(row.roles.map((role) => ({ role })), false, walletPassword)');
    const ui = read('src/ui/import-account.tsx');
    expect(ui).toContain('若匹配到的密钥只有 owner,必须填写钱包密码');
    expect(ui).toContain('If the matched keys are owner-only, the wallet password is required');
  });
});

describe('P1-5 vault read-modify-write lock', () => {
  it('serializes concurrent vault writes so no key is lost', async () => {
    const vault: Record<string, string> = {};
    const rmw = (key: string, value: string) => withStorageWriteLock(async () => {
      const snap = { ...vault };
      await new Promise((r) => setTimeout(r, 25));
      snap[key] = value;
      for (const k of Object.keys(vault)) delete vault[k];
      Object.assign(vault, snap);
    });
    await Promise.all([rmw('active', 'a'), rmw('memo', 'm'), rmw('owner', 'o')]);
    expect(vault).toEqual({ active: 'a', memo: 'm', owner: 'o' });
  });

  it('covers vault, ownerVault, phraseVault, seedVault and meta write paths', () => {
    const bg = read('src/background/index.ts');
    const store = read('src/background/store.ts');
    expect(store).toContain('export async function mutateMeta');
    expect(store).toContain('withStorageWriteLock');
    expect(store).toContain('seedVault');
    for (const name of ['withVault', 'saveVault', 'addAccountToWallet', 'persistOwnerKeys', 'persistBackupPhrase', 'removeAccount', 'changePassword', 'storeReplacementKeys']) {
      expect(bg).toContain(name);
    }
    expect(bg).toContain('rekeySeedRecord');
    expect(bg).toMatch(/async function withVault[\s\S]*withStorageWriteLock/);
    expect(bg).toMatch(/async function persistOwnerKeys[\s\S]*withStorageWriteLock/);
    expect(bg).toMatch(/async function persistBackupPhrase[\s\S]*withStorageWriteLock/);
    expect(bg).toMatch(/async function addAccountToWallet[\s\S]*withStorageWriteLock/);
    expect(bg).toMatch(/async function removeAccount[\s\S]*withStorageWriteLock/);
    expect(bg).toMatch(/async function changePassword[\s\S]*withStorageWriteLock/);
    expect(bg).toMatch(/async function storeReplacementKeys[\s\S]*withStorageWriteLock/);
  });
});

describe('P1-9 password length and failure backoff', () => {
  beforeEach(() => {
    installSessionChrome();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T00:00:00Z'));
  });
  afterEach(() => { vi.useRealTimers(); });

  it('raises the new-password minimum to 10 without blocking unlock of an existing 8-character vault', async () => {
    expect(MIN_NEW_PASSWORD_LENGTH).toBe(10);
    const bg = read('src/background/index.ts');
    expect(bg).toContain('pw.length < MIN_NEW_PASSWORD_LENGTH');
    expect(bg).toContain("throw new Error('钱包密码至少 10 位')");
    const unlock = bg.slice(bg.indexOf("case 'unlock'"), bg.indexOf("case 'lock'"));
    expect(unlock).not.toContain('validatePassword');
    expect(read('src/ui/onboarding.tsx')).toContain('至少 10 个字符');
    expect(read('src/ui/settings.tsx')).toContain('至少 10 位');
    const { blob } = await createVault('12345678', { accounts: [] }, 100_000);
    await expect(unlockVault('12345678', blob)).resolves.toMatchObject({ data: { accounts: [] } });
  });

  it('starts exponential backoff after 3 consecutive failures and clears on success', async () => {
    expect(passwordCooldownMs(1)).toBe(0);
    expect(passwordCooldownMs(2)).toBe(0);
    expect(PASSWORD_COOLDOWN_MS).toEqual([2_000, 5_000, 15_000, 30_000, 60_000]);
    expect(passwordCooldownMs(3)).toBe(2_000);
    expect(passwordCooldownMs(4)).toBe(5_000);
    expect(passwordCooldownMs(5)).toBe(15_000);
    expect(passwordCooldownMs(6)).toBe(30_000);
    expect(passwordCooldownMs(7)).toBe(60_000);
    expect(passwordCooldownMs(12)).toBe(60_000);

    await notePasswordFailure();
    await notePasswordFailure();
    await expect(assertPasswordAttemptAllowed()).resolves.toBeUndefined();
    await notePasswordFailure();
    await expect(assertPasswordAttemptAllowed()).rejects.toThrow(/密码尝试过于频繁,请 \d+ 秒后再试/);
    expect(sessionData[PASSWORD_LIMIT_KEY]).toMatchObject({ fails: 3 });

    vi.advanceTimersByTime(2_000);
    await expect(assertPasswordAttemptAllowed()).resolves.toBeUndefined();
    await notePasswordFailure();
    await expect(assertPasswordAttemptAllowed()).rejects.toThrow(/5 秒后再试/);

    await notePasswordSuccess();
    expect(sessionData[PASSWORD_LIMIT_KEY]).toBeUndefined();
    await expect(assertPasswordAttemptAllowed()).resolves.toBeUndefined();
  });

  it('shares the limiter across password checks and persists it in storage.session', async () => {
    const bg = read('src/background/index.ts');
    expect(bg).toContain('withPasswordAttempt');
    for (const fn of ['unlockWithMigration', 'verifyWalletPassword', 'revealKeys', 'changePassword']) {
      const start = bg.indexOf(`async function ${fn}(`);
      expect(start).toBeGreaterThan(-1);
      expect(bg.slice(start, start + 400)).toContain('withPasswordAttempt');
    }
    expect(bg).toContain('async function revealBackupPhrase');
    expect(bg.slice(bg.indexOf('async function revealBackupPhrase('), bg.indexOf('async function removeOwnerKey('))).toContain('verifyWalletPassword');

    await expect(withPasswordAttempt(async () => { throw new Error('密码错误'); })).rejects.toThrow('密码错误');
    await expect(withPasswordAttempt(async () => { throw new Error('密码错误'); })).rejects.toThrow('密码错误');
    await expect(withPasswordAttempt(async () => { throw new Error('密码错误'); })).rejects.toThrow('密码错误');
    await expect(withPasswordAttempt(async () => 'ok')).rejects.toThrow(/过于频繁/);
    expect(sessionData[PASSWORD_LIMIT_KEY]).toBeTruthy();

    vi.resetModules();
    const again = await import('../src/background/password-limit');
    await expect(again.assertPasswordAttemptAllowed()).rejects.toThrow(/过于频繁/);
  });
});

describe('backend high-risk confirmation', () => {
  it('rejects a high-risk action without a matching confirmName', () => {
    expect(transactionIsHighRisk({ ops: [[OPS_BY_NAME.get('proposal_update')!.id, {}]] })).toBe(true);
    expect(transactionIsHighRisk({ ops: [[OPS_BY_NAME.get('withdraw_permission_create')!.id, {}]] })).toBe(true);
    expect(transactionIsHighRisk({ ops: [[OPS_BY_NAME.get('override_transfer')!.id, {}]] })).toBe(true);
    expect(transactionIsHighRisk({ simHighRisk: true })).toBe(true);
    expect(transactionIsHighRisk({ descRisk: 'high' })).toBe(true);
    expect(() => assertHighRiskConfirm({
      high: true, requiresOwner: false, expectedName: 'alice',
    })).toThrow(HIGH_RISK_NAME_REQUIRED);
    expect(() => assertHighRiskConfirm({
      high: true, requiresOwner: false, confirmName: 'bob', expectedName: 'alice',
    })).toThrow(HIGH_RISK_NAME_REQUIRED);
    expect(() => assertHighRiskConfirm({
      high: true, requiresOwner: false, confirmName: 'Alice', expectedName: 'alice',
    })).not.toThrow();
  });

  it('still requires the wallet password for owner operations', () => {
    expect(() => assertHighRiskConfirm({
      high: true, requiresOwner: true, confirmName: 'alice', expectedName: 'alice',
    })).toThrow(/钱包密码/);
    expect(() => assertHighRiskConfirm({
      high: true, requiresOwner: true, confirmName: 'alice', expectedName: 'alice', ownerPassword: 'secret',
    })).not.toThrow();
  });

  it('recomputes risk in resolveApproval, executeTransfer, executeWalletOps and executeSwapRoute', () => {
    const bg = read('src/background/index.ts');
    expect(bg).toContain('assertHighRiskConfirm(');
    expect(bg).toContain('transactionIsHighRisk(');
    expect(bg).toContain('assertSwapRouteConfirm(');
    expect(bg).toMatch(/async function resolveApproval[\s\S]*assertHighRiskConfirm/);
    expect(bg).toMatch(/async function executeTransfer[\s\S]*assertHighRiskConfirm/);
    expect(bg).toMatch(/async function executeWalletOps[\s\S]*assertHighRiskConfirm/);
    expect(bg).toMatch(/async function executeSwapRoute[\s\S]*assertSwapRouteConfirm/);
  });
});

describe('swap high-impact confirmation', () => {
  it('rejects execute when high impact or unverified hops are not acknowledged', () => {
    expect(() => assertSwapRouteConfirm({ priceImpactBps: PRICE_IMPACT_HIGH_BPS })).toThrow(SWAP_HIGH_IMPACT_REQUIRED);
    expect(() => assertSwapRouteConfirm({ priceImpactBps: PRICE_IMPACT_HIGH_BPS, ackHighImpact: true })).not.toThrow();
    expect(() => assertSwapRouteConfirm({ priceImpactBps: 10, unverified: true })).toThrow(SWAP_UNVERIFIED_REQUIRED);
    expect(() => assertSwapRouteConfirm({ priceImpactBps: 10, unverified: true, allowUnverified: true })).not.toThrow();
  });

  it('sends ackHighImpact from the swap page with the same field the backend reads', () => {
    const route: SwapRouteView = {
      id: '1.19.1', poolIds: ['1.19.1'], hops: [], fromAsset: '1.3.0', toAsset: '1.3.113',
      unverified: false, amountIn: '1', expectedOut: '1', minOut: '1', priceImpactBps: 1200,
      hop1ToleranceBps: 0, remainingSlippageBps: 50, intermediateDust: '0',
    };
    const frozen = freezeSwapQuote({ fromId: '1.3.0', toId: '1.3.113', amount: '1', slippageBps: 50, route, assets: {} });
    expect(frozenSwapSubmit(frozen, '1.2.5', false, true)).toMatchObject({ ackHighImpact: true, allowUnverified: false });
    expect(read('src/ui/swap.tsx')).toContain('ackHighImpact');
    expect(read('src/ui/swap.tsx')).toContain('high && ack');
    expect(read('src/background/index.ts')).toContain('ackHighImpact: req.ackHighImpact');
  });
});

describe('dApp fee guard', () => {
  const transfer = (fee: string, asset = '1.3.0'): [number, Record<string, unknown>] => [
    0, { fee: { amount: fee, asset_id: asset }, from: '1.2.1', to: '1.2.2', amount: { amount: '1', asset_id: '1.3.0' }, extensions: [] },
  ];

  it('raises risk when the supplied fee is more than 5x the required fee', () => {
    const quotes = pairRequiredFees([transfer('600')], [{ amount: '100', asset_id: '1.3.0' }]);
    const assessed = assessSuppliedFees(quotes);
    expect(FEE_HIGH_RATIO).toBe(5n);
    expect(assessed.high).toBe(true);
    expect(assessed.reject).toBe(false);
    expect(assessed.reasons.some((r) => /手续费/.test(r.zh))).toBe(true);
  });

  it('rejects a fee above the hard cap of 100x required', () => {
    const quotes = pairRequiredFees([transfer(String(100n * FEE_HARD_RATIO + 1n))], [{ amount: '100', asset_id: '1.3.0' }]);
    const assessed = assessSuppliedFees(quotes);
    expect(assessed.reject).toBe(true);
    expect(FEE_REJECT_MESSAGE).toContain('拒绝签名');
  });

  it('treats an unknown fee asset as high risk and does not rewrite incoming fees', () => {
    const assessed = assessSuppliedFees([{
      supplied: 50n, suppliedAsset: '1.3.9999', required: null, requiredAsset: null,
    }]);
    expect(assessed.high).toBe(true);
    const raw = {
      ref_block_num: 1, ref_block_prefix: 2, expiration: '2030-01-01T00:00:00',
      operations: [transfer('999999')], extensions: [], signatures: [],
    };
    const parsed = parseIncomingTransaction(raw);
    expect((parsed.tx.operations[0]![1] as { fee: { amount: string } }).fee.amount).toBe('999999');
    expect(read('src/lib/incoming-tx.ts')).toContain('assertFeesPreserved');
    expect(read('src/background/index.ts')).toContain('assessOperationFees');
    expect(read('src/background/index.ts')).toContain('FEE_REJECT_MESSAGE');
  });
});

describe('operation count limits', () => {
  const transfer = () => ['transfer', { fee: { amount: 0, asset_id: '1.3.0' }, from: '1.2.1', to: '1.2.2', amount: { amount: '1', asset_id: '1.3.0' }, extensions: [] }];

  it('rejects more than 50 operations', () => {
    expect(MAX_OPS_PER_LEVEL).toBe(50);
    expect(normalizeOperations(Array.from({ length: 50 }, transfer))).toHaveLength(50);
    expect(() => normalizeOperations(Array.from({ length: 51 }, transfer))).toThrow(/最多 50 个操作/);
  });
});
