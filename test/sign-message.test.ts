import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bjs } from './bjs';
import { deriveAccountKeys, publicKeyFromPrivate, publicKeyToString, randomPrivateKey } from '../src/lib/keys';
import { bytesToHex, concatBytes, hexToBytes, utf8 } from '../src/lib/bytes';
import { isCanonical } from '../src/lib/tx';
import { normalizeOperations, serializeTransaction } from '../src/lib/ops';
import { NETWORKS } from '../src/lib/networks';
import {
  accountNotPermittedPhrase, beginSignMessageRequest, dappText, findMemoPrivateKey, formatHex, looksLikeTransactionPreimage,
  memoKeyAlsoAuthority, messageSignBlock, missingMemoKey, missingMemoPhrase, MSG, MSG_ERR, NODE_MEMO_BLOCK,
  signMessageBytes, verifyMessageSignature, watchOnlyMessage, watchOnlyPhrase, MAX_MESSAGE_BYTES, TEXT_PREVIEW_CHARS,
  type MessageKeyCheck, type PreparedSignMessage,
} from '../src/lib/sign-message';
import { networkTitle } from '../src/lib/networks';
import { shownError } from '../src/lib/amount';

const { PrivateKey, PublicKey, Signature } = bjs;
const CHAIN_IDS = [NETWORKS.mainnet.chainId, NETWORKS.testnet.chainId];
const MAINNET = NETWORKS.mainnet.chainId;
const CJK = /[\u3400-\u9fff]/;
const root = join(__dirname, '..');

function bjsPriv(priv: Uint8Array) {
  return PrivateKey.fromBuffer(Buffer.from(priv));
}
function bjsPub(priv: Uint8Array) {
  return PublicKey.fromBuffer(Buffer.from(publicKeyFromPrivate(priv)));
}

const alice = { id: '1.2.17', name: 'alice' };
const bob = { id: '1.2.18', name: 'bob' };
const permitted = [alice, bob];
const wallets = [
  { id: alice.id, name: alice.name, watchOnly: false },
  { id: bob.id, name: bob.name, watchOnly: false },
];

function request(params: unknown, extra?: Partial<{ permitted: typeof permitted; walletAccounts: typeof wallets }>): PreparedSignMessage {
  return beginSignMessageRequest({
    params,
    permitted: extra?.permitted ?? permitted,
    walletAccounts: extra?.walletAccounts ?? wallets,
    chainIds: CHAIN_IDS,
  });
}

function okCheck(over: Partial<MessageKeyCheck> = {}): MessageKeyCheck {
  return {
    unlocked: true,
    stillPermitted: true,
    accountId: alice.id,
    accountName: alice.name,
    missingWalletAccount: false,
    watchOnly: false,
    chainAccountFound: true,
    chainMemoPub: 'BTSmemo',
    expectedPub: 'BTSmemo',
    hasMemoPrivateKey: true,
    ...over,
  };
}

describe('message sign / verify matches bitsharesjs Signature.signBuffer', () => {
  const samples = ['hello', '中文登录 ✓', 'a\nb\tc', 'login challenge', ''];
  for (const message of samples.filter((m) => m.length > 0)) {
    it(`utf8 ${JSON.stringify(message).slice(0, 24)}`, () => {
      const priv = randomPrivateKey();
      const bytes = utf8(message);
      const sig = signMessageBytes(bytes, priv);
      expect(sig).toMatch(/^[0-9a-f]{130}$/);
      expect(isCanonical(hexToBytes(sig))).toBe(true);
      expect(verifyMessageSignature(bytes, sig, publicKeyFromPrivate(priv))).toBe(true);
      const ref = Signature.fromHex(sig);
      const pub = bjsPub(priv);
      expect(ref.verifyBuffer(Buffer.from(message, 'utf8'), pub)).toBe(true);
      expect(ref.recoverPublicKeyFromBuffer(Buffer.from(message, 'utf8')).toString()).toBe(publicKeyToString(publicKeyFromPrivate(priv)));
      const theirs = Signature.signBuffer(Buffer.from(message, 'utf8'), bjsPriv(priv));
      expect(verifyMessageSignature(bytes, theirs.toHex(), publicKeyFromPrivate(priv))).toBe(true);
      expect(verifyMessageSignature(utf8(message + '!'), sig, publicKeyFromPrivate(priv))).toBe(false);
      expect(verifyMessageSignature(bytes, sig, publicKeyFromPrivate(randomPrivateKey()))).toBe(false);
    });
  }

  it('hex encoding hashes the decoded bytes, which signHex verifies', () => {
    const priv = randomPrivateKey();
    const raw = Uint8Array.from([0x00, 0x01, 0xff, 0x10]);
    const sig = signMessageBytes(raw, priv);
    const theirs = Signature.signHex(bytesToHex(raw), bjsPriv(priv));
    expect(theirs.verifyBuffer(Buffer.from(raw), bjsPub(priv))).toBe(true);
    expect(verifyMessageSignature(raw, theirs.toHex(), publicKeyFromPrivate(priv))).toBe(true);
    expect(Signature.fromHex(sig).verifyBuffer(Buffer.from(raw), bjsPub(priv))).toBe(true);
    // hashing the hex text itself is a different message
    expect(verifyMessageSignature(utf8(bytesToHex(raw)), sig, publicKeyFromPrivate(priv))).toBe(false);
  });

  it('refuses a chain-id transaction preimage even though that signature would verify', () => {
    const keys = deriveAccountKeys('alice', 'pw-1');
    const txBytes = serializeTransaction({
      ref_block_num: 1, ref_block_prefix: 2, expiration: '2026-12-01T00:00:00',
      operations: normalizeOperations([['transfer', {
        fee: { amount: 1, asset_id: '1.3.0' }, from: '1.2.5', to: '1.2.6',
        amount: { amount: 1, asset_id: '1.3.0' }, extensions: [],
      }]]),
      extensions: [],
    });
    const preimage = concatBytes(hexToBytes(MAINNET), txBytes);
    expect(looksLikeTransactionPreimage(preimage, CHAIN_IDS)).toBe(true);
    expect(() => request({ message: bytesToHex(preimage), encoding: 'hex' })).toThrow(MSG_ERR.looksLikeTx);
    // This is why the active key is not used: the same compact signature verifies over chainId||tx.
    const sig = signMessageBytes(preimage, keys.memo);
    expect(Signature.fromHex(sig).verifyBuffer(Buffer.from(preimage), bjsPub(keys.memo))).toBe(true);
    expect(looksLikeTransactionPreimage(hexToBytes(MAINNET), CHAIN_IDS)).toBe(false);
    expect(looksLikeTransactionPreimage(concatBytes(hexToBytes(NETWORKS.testnet.chainId), new Uint8Array([1])), CHAIN_IDS)).toBe(true);
  });
});

describe('bts_signMessage request handling', () => {
  it('rejects before parsing when the site is not connected', () => {
    expect(() => request(undefined, { permitted: [] })).toThrow(MSG_ERR.unauthorized);
    expect(() => request({ message: 'hi' }, { permitted: [] })).toThrow(MSG_ERR.unauthorized);
  });

  it('rejects malformed params', () => {
    expect(() => request(null)).toThrow(MSG_ERR.params);
    expect(() => request(['hi'])).toThrow(MSG_ERR.params);
    expect(() => request({})).toThrow(MSG_ERR.messageType);
    expect(() => request({ message: 1 })).toThrow(MSG_ERR.messageType);
    expect(() => request({ message: '' })).toThrow(MSG_ERR.messageEmpty);
    expect(() => request({ message: 'aa', encoding: 'base64' })).toThrow(MSG_ERR.encoding);
    expect(() => request({ message: '0x61', encoding: 'hex' })).toThrow(MSG_ERR.hex);
    expect(() => request({ message: 'abc', encoding: 'hex' })).toThrow(MSG_ERR.hex);
    expect(() => request({ message: '', encoding: 'hex' })).toThrow(MSG_ERR.messageEmpty);
    expect(() => request({ message: 'a'.repeat(MAX_MESSAGE_BYTES + 1) })).toThrow(MSG_ERR.tooLong);
    expect(() => request({ message: '中'.repeat(3000) })).toThrow(MSG_ERR.tooLong);
  });

  it('defaults to the current authorized account and accepts an explicit id', () => {
    const cur = request({ message: 'hello' });
    expect(cur.account).toEqual(alice);
    expect(cur.encoding).toBe('utf8');
    expect(cur.text).toBe('hello');
    expect(cur.showHex).toBe(false);
    expect(bytesToHex(cur.bytes)).toBe(bytesToHex(utf8('hello')));
    expect(request({ message: 'hello', account: bob.id }).account).toEqual(bob);
    expect(() => request({ message: 'hello', account: '1.2.99' })).toThrow('账户 1.2.99 未授权给此站点');
    expect(() => request({ message: 'hello', account: 'alice' })).toThrow(MSG_ERR.accountId);
    expect(() => request({ message: 'hello', account: '1.3.0' })).toThrow(MSG_ERR.accountId);
  });

  it('refuses watch-only and a missing wallet account before any signature', () => {
    expect(() => request({ message: 'hi' }, {
      walletAccounts: [{ id: alice.id, name: alice.name, watchOnly: true }],
    })).toThrow(watchOnlyMessage(alice.id));
    expect(() => request({ message: 'hi' }, { walletAccounts: [] })).toThrow(`账户 ${alice.id} 在钱包中没有私钥`);
  });

  it('does not require the wallet to be unlocked in order to build the request', () => {
    // Unlock happens in the confirm window. The request helper has no unlock flag
    // and still returns the message the window will show.
    const prepared = request({ message: 'while locked' });
    expect(prepared.text).toBe('while locked');
  });

  it('shows plain text, and hex for binary, hex encoding, and long input', () => {
    const text = request({ message: 'ok\nline' });
    expect(text.showHex).toBe(false);
    expect(text.text).toBe('ok\nline');
    const binary = request({ message: 'has\u0000nul' });
    expect(binary.showHex).toBe(true);
    expect(binary.text).toBeNull();
    expect(binary.binary).toBe(true);
    const bidi = request({ message: 'a\u202eb' });
    expect(bidi.showHex).toBe(true);
    const hex = request({ message: '00ff', encoding: 'hex' });
    expect(hex.showHex).toBe(true);
    expect(hex.text).toBeNull();
    expect(hex.raw).toBe('00ff');
    expect(bytesToHex(hex.bytes)).toBe('00ff');
    const long = request({ message: 'x'.repeat(TEXT_PREVIEW_CHARS + 5) });
    expect(long.text).toHaveLength(TEXT_PREVIEW_CHARS + 5);
    expect(long.showHex).toBe(false);
    // the chain id as text is not a transaction preimage
    expect(request({ message: MAINNET }).showHex).toBe(false);
    expect(request({ message: MAINNET, encoding: 'hex' }).bytes).toHaveLength(32);
  });

  it('uses the wallet account name', () => {
    const prepared = request({ message: 'n' }, {
      walletAccounts: [{ id: alice.id, name: 'nickname', watchOnly: false }],
    });
    expect(prepared.account.name).toBe('nickname');
  });
});

describe('memo key selection and confirm blocks', () => {
  const derived = deriveAccountKeys('carol', 'memo-pass');
  const memoPub = publicKeyToString(publicKeyFromPrivate(derived.memo));
  const material = (role: 'owner' | 'active' | 'memo', key = derived.memo) => [{ role, privHex: bytesToHex(key) }];

  it('selects the memo private key and skips owner material', () => {
    const found = findMemoPrivateKey(material('memo'), memoPub, 'BTS');
    expect(found && bytesToHex(found)).toBe(bytesToHex(derived.memo));
    expect(findMemoPrivateKey(material('owner', derived.memo), memoPub, 'BTS')).toBeNull();
    expect(bytesToHex(findMemoPrivateKey(material('active', derived.memo), memoPub, 'BTS')!)).toBe(bytesToHex(derived.memo));
    const testPub = publicKeyToString(publicKeyFromPrivate(derived.memo), 'TEST');
    expect(findMemoPrivateKey(material('memo'), testPub, 'BTS')).toBeNull();
    expect(bytesToHex(findMemoPrivateKey(material('memo'), testPub, 'TEST')!)).toBe(bytesToHex(derived.memo));
    expect(findMemoPrivateKey([{ role: 'memo', privHex: 'abcd' }], memoPub, 'BTS')).toBeNull();
  });

  it('flags a memo key that is also an authority key', () => {
    expect(memoKeyAlsoAuthority(memoPub, [memoPub], [])).toBe(true);
    expect(memoKeyAlsoAuthority(memoPub, [], [memoPub])).toBe(true);
    expect(memoKeyAlsoAuthority(memoPub, ['BTSother'], ['BTSowner'])).toBe(false);
  });

  it('returns a bilingual block, with English free of Chinese', () => {
    expect(messageSignBlock(okCheck())).toBeNull();
    const cases = [
      okCheck({ unlocked: false }),
      okCheck({ stillPermitted: false }),
      okCheck({ missingWalletAccount: true }),
      okCheck({ watchOnly: true }),
      okCheck({ chainAccountFound: false }),
      okCheck({ chainMemoPub: '' }),
      okCheck({ chainMemoPub: 'BTSnew' }),
      okCheck({ hasMemoPrivateKey: false }),
    ];
    for (const c of cases) {
      const block = messageSignBlock(c);
      expect(block, JSON.stringify(c)).toBeTruthy();
      expect(block!.zh.length).toBeGreaterThan(0);
      expect(block!.en, block!.en).not.toMatch(CJK);
    }
    expect(messageSignBlock(okCheck({ unlocked: false }))!.zh).toBe(MSG_ERR.unlock);
    expect(messageSignBlock(okCheck({ hasMemoPrivateKey: false }))!.zh).toBe(missingMemoKey(alice.name));
    expect(NODE_MEMO_BLOCK.en).not.toMatch(CJK);
    expect(formatHex('0A1b')).toBe('0a 1b');
  });
});

describe('message confirm copy', () => {
  it('keeps Chinese out of the English approval strings', () => {
    const src = readFileSync(join(root, 'src/ui/approval.tsx'), 'utf8');
    const fn = src.slice(src.indexOf('function SignMessage'), src.indexOf('\nfunction Sign('));
    const quoted = [...fn.matchAll(/, '([^']*)'/g)].map((m) => m[1]!);
    const templated = [...fn.matchAll(/, `([^`]*)`/g)].map((m) => m[1]!);
    const english = [...quoted, ...templated];
    expect(english.length).toBeGreaterThan(8);
    for (const line of english) expect(line, line).not.toMatch(CJK);
    expect(fn).toContain('This is not a transaction and will not be broadcast');
    expect(fn).toContain('Memo public key (memo)');
  });

  it('routes bts_signMessage through the shared helper in the background', () => {
    const bg = readFileSync(join(root, 'src/background/index.ts'), 'utf8');
    expect(bg).toContain("case 'bts_signMessage'");
    expect(bg).toContain('beginSignMessageRequest');
    expect(bg).toContain('signMessageBytes');
    expect(bg).toContain('findMemoPrivateKey');
    expect(bg).toContain('dappText(lang, MSG.rejected)');
    expect(bg).toContain('dappText(lang, MSG.closed)');
  });
});

describe('message errors follow the wallet language', () => {
  const en = (params: unknown, extra?: { permitted?: typeof permitted; walletAccounts?: typeof wallets }) => beginSignMessageRequest({
    params,
    permitted: extra?.permitted ?? permitted,
    walletAccounts: extra?.walletAccounts ?? wallets,
    chainIds: CHAIN_IDS,
    lang: 'en',
  });

  it('uses English for reject, close, and every new message-sign failure', () => {
    for (const p of Object.values(MSG)) expect(p.en, p.en).not.toMatch(CJK);
    expect(dappText('zh', MSG.rejected)).toBe('用户拒绝了请求');
    expect(dappText('en', MSG.rejected)).toBe('The user rejected the request');
    expect(dappText('zh', MSG.closed)).toBe('用户关闭了确认窗口');
    expect(dappText('en', MSG.closed)).toBe('The user closed the confirmation window');
    expect(() => en(undefined, { permitted: [] })).toThrow(MSG.unauthorized.en);
    expect(() => en(null)).toThrow(MSG.params.en);
    expect(() => en({ message: '' })).toThrow(MSG.messageEmpty.en);
    expect(() => en({ message: '0x61', encoding: 'hex' })).toThrow(MSG.hex.en);
    expect(() => en({ message: 'abc', encoding: 'hex' })).toThrow(MSG.hex.en);
    expect(() => en({ message: 'a'.repeat(MAX_MESSAGE_BYTES + 1) })).toThrow(MSG.tooLong.en);
    expect(() => en({ message: 'hi', account: '1.2.99' })).toThrow(accountNotPermittedPhrase('1.2.99').en);
    expect(() => en({ message: 'hi' }, { walletAccounts: [{ id: alice.id, name: alice.name, watchOnly: true }] })).toThrow(watchOnlyPhrase(alice.id).en);
    const preimage = concatBytes(hexToBytes(MAINNET), new Uint8Array([1]));
    expect(() => en({ message: bytesToHex(preimage), encoding: 'hex' })).toThrow(MSG.looksLikeTx.en);
    expect(dappText('en', missingMemoPhrase('alice'))).toBe(missingMemoPhrase('alice').en);
    expect(missingMemoPhrase('alice').en).not.toMatch(CJK);
    expect(dappText('zh', MSG.hex)).toBe(MSG_ERR.hex);
  });
});

describe('confirm window layout and labels', () => {
  it('uses a fixed header, a scrolling body, and a non-sticky footer', () => {
    const css = readFileSync(join(root, 'static/styles.css'), 'utf8');
    const ui = readFileSync(join(root, 'src/ui/approval.tsx'), 'utf8');
    const sign = ui.slice(ui.indexOf('function SignMessage'), ui.indexOf('\nfunction Sign('));
    const head = sign.indexOf('className="approval-head"');
    const block = sign.indexOf('data-testid="msg-block"');
    const body = sign.indexOf('className="approval-body"');
    expect(head).toBeGreaterThan(-1);
    expect(block).toBeGreaterThan(head);
    expect(body).toBeGreaterThan(block);
    expect(sign).toContain('className="raw msg-body"');
    expect(css).toMatch(/\.approval-page > \.approval-body\s*\{[^}]*overflow-y:\s*auto/);
    expect(css).toMatch(/\.approval-page > \.approval-body\s*\{[^}]*min-height:\s*0/);
    expect(css).toMatch(/\.approval-footer\s*\{[^}]*position:\s*relative/);
    expect(css).toMatch(/pre\.msg-body\s*\{[^}]*max-height:\s*none/);
    expect(css).toMatch(/::-webkit-scrollbar\s*\{[^}]*width:\s*10px/);
    expect(readFileSync(join(root, 'src/ui/confirm-card.tsx'), 'utf8')).not.toMatch(/approval-footer send-footer/);
  });

  it('translates the network title and the unlock password error', () => {
    expect(networkTitle('mainnet', 'en')).toBe('BitShares Mainnet');
    expect(networkTitle('mainnet', 'zh')).toBe('BitShares 主网');
    expect(networkTitle('testnet', 'en')).toBe('BitShares Testnet');
    expect(networkTitle('testnet', 'en')).not.toMatch(CJK);
    const en = (zh: string, english: string) => english;
    const zh = (chinese: string) => chinese;
    expect(shownError(new Error('密码错误'), en)).toBe('Incorrect password');
    expect(shownError(new Error('密码错误'), zh)).toBe('密码错误');
  });
});
