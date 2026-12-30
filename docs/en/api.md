---
title: API reference
nav: API reference
order: 4
description: Parameters, return values and errors for bts_chainId, bts_accounts, bts_requestAccounts, bts_signTransaction, bts_signActiveTransaction, bts_signAndBroadcast and bts_signMessage.
---

# API reference

Every method goes through the same entry point:

```js
const result = await window.bitshares.request({ method, params });
```

- `method` must be a string, otherwise the promise rejects with `method required`.
- `params` is optional. `bts_signTransaction`, `bts_signActiveTransaction` and `bts_signAndBroadcast` read `params.operations`, or a complete `params.transaction` (optionally with `params.signers`). `bts_signMessage` reads `params.message`, and optionally `encoding` and `account`.
- On success the promise resolves to that method's return value. On failure it rejects an `Error` that has **only a `message` string, and no numeric error code**. See [Errors](errors.html) for the full list.
- An unknown method returns `不支持的方法: <method>`.

The methods below are implemented.

## `bts_chainId` {#bts_chainId}

Returns the chain id and network id of the network **currently selected in the wallet**. A dApp cannot switch networks through the API; it can only read. When the user switches in the wallet, the page receives [`chainChanged`](events.html#chainChanged).

**Parameters:** none (`params` is ignored).

**Return value:**

```json
{
  "chainId": "4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8",
  "network": "mainnet",
  "node": "wss://api.bitshares.dev"
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `chainId` | `string` | 64-character hex chain id (no `0x` prefix) |
| `network` | `"mainnet"` \| `"testnet"` | Wallet network id |
| `node` | `string` (optional) | Node the wallet is using or has configured on the current network. Present only when the URL is a legal `ws://` or `wss://` address |

See [Mainnet and testnet](networks.html) for the exact values. You do not need to connect accounts first.

## `bts_accounts` {#bts_accounts}

Returns the accounts the user has already authorized for **this origin on the current network**. It does not open an approval window.

**Parameters:** none.

**Return value:** `{ id, name }[]`. For example:

```json
[
  { "id": "1.2.0", "name": "committee-account" }
]
```

**Order:** if the wallet's current account is authorized for this site it comes first, and the other accounts follow in the order the user last used them. If the current account is not authorized for this site, only the authorized accounts are returned, in the same order (the first item is still the authorized account the user used most recently). So `accounts[0]` is the account the user is working with, also after a page refresh. When the user switches accounts in the wallet, the page receives [`accountsChanged`](events.html#accountsChanged).

The method returns an empty array `[]`, not an error, when:

- the user has not authorized this origin;
- the wallet is locked (even if it was authorized earlier);
- the user switched to a network where this origin has no authorized accounts.

Permissions are stored per origin and network. Accounts authorized on mainnet do not appear automatically on testnet.

## `bts_requestAccounts` {#bts_requestAccounts}

Asks the user to authorize wallet accounts on the current network for this origin.

**Parameters:** none. The dApp cannot name the accounts in the request; the user selects them in the approval window.

**Return value:** the same shape as `bts_accounts`, `{ id, name }[]`, with the wallet's current account first (if authorized). The approval window also pre-selects the current account.

**Behavior:**

1. If this origin already has authorized accounts on the current network **and the wallet is unlocked**, those accounts are returned immediately, with no popup.
2. Otherwise a connect window opens, listing the wallet's accounts on the current network (including watch-only accounts). The user must select at least one.
3. After approval, the permission is written to extension storage and the promise resolves with the selected accounts.
4. Rejecting the window fails with `用户拒绝了请求`; closing it fails with `用户关闭了确认窗口`; leaving it for 5 minutes fails with `请求超时`.

An origin may have only one pending approval at a time, otherwise you get `该站点已有待处理的请求`. The wallet allows at most 5 pending approvals in total, otherwise `待处理请求过多`.

A watch-only account can be authorized (it will appear in `bts_accounts`) but cannot sign. Signing with it fails with `账户 <id> 在钱包中没有私钥`.

Only the user can revoke a site's permission, from the wallet settings. There is no dApp method to revoke. A “disconnect” control on your page only clears your local cache; it does not change the wallet's stored permission.

## `bts_signTransaction` {#bts_signTransaction}

Builds and signs a transaction **without broadcasting it**. The approval window is labelled as sign-only. Use this to preview or debug, or if you will submit the signed transaction to a node yourself.

**Parameters:**

```json
{
  "operations": [
    ["transfer", { "from": "1.2.0", "to": "1.2.17", "amount": { "amount": "1", "asset_id": "1.3.0" }, "extensions": [] }]
  ]
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `operations` | array of length 1–50 | Each item is `[type, data]`. The type may be an operation name string (preferred, e.g. `"transfer"`) or a numeric id (e.g. `0`) |

When only `operations` is sent, do not send `ref_block_num`, `ref_block_prefix`, a transaction-level `expiration` or `signatures`: the wallet uses only `operations`. It fills in the fee, the reference block and the transaction expiration. See [Operation types](operations.html) for field layouts.

A complete transaction can be sent instead. The wallet then signs those bytes as-is and does not rewrite the reference block, expiration, fees or `extensions`:

```json
{
  "transaction": {
    "ref_block_num": 12345,
    "ref_block_prefix": 67890,
    "expiration": "2026-12-01T03:00:00",
    "operations": [],
    "extensions": [],
    "signatures": ["…existing signatures…"]
  },
  "signers": ["1.2.17"]
}
```

`signers` is optional. When present, only those authorized non-watch accounts may sign. When omitted, the wallet matches every authorized non-watch account that can add weight, including members listed in a multisig `account_auths`.

**Return value:**

A request that only sends `operations` keeps the original shape:

```json
{
  "txid": "…64 hex characters…",
  "broadcasted": false,
  "signed_transaction": {
    "ref_block_num": 12345,
    "ref_block_prefix": 67890,
    "expiration": "2026-12-01T03:00:00",
    "operations": [],
    "extensions": [],
    "signatures": ["…"]
  }
}
```

A request that sends `transaction` returns both `signed` and `signed_transaction`. They are the same merged transaction, with original signatures kept in order:

```json
{
  "signed": { "ref_block_num": 12345, "ref_block_prefix": 67890, "expiration": "2026-12-01T03:00:00", "operations": [], "extensions": [], "signatures": ["…"] },
  "signed_transaction": { "ref_block_num": 12345, "ref_block_prefix": 67890, "expiration": "2026-12-01T03:00:00", "operations": [], "extensions": [], "signatures": ["…"] },
  "txid": "…64 hex characters…",
  "addedSignatures": ["…signatures added this time…"],
  "weightSatisfied": false,
  "broadcasted": false
}
```

`expiration` is a chain UTC timestamp with no zone suffix (`YYYY-MM-DDTHH:MM:SS`).

**Preconditions:**

- This origin must already be authorized with `bts_requestAccounts`, otherwise: `未授权:请先调用 bts_requestAccounts`.
- Every account that must sign or encrypt a memo has to be authorized for this origin and must have a private key in the wallet (not watch-only). If that account is a multisig, signing is also allowed when an authorized non-watch member can add weight through the on-chain `active` / `owner` authority.

The call opens an approval window. The window is filled from a decode of the transaction bytes plus chain lookups (account names, asset symbols, decrypted memos, pool quotes, risk flags), not by echoing your JSON.

## `bts_signActiveTransaction` {#bts_signActiveTransaction}

Builds and signs a transaction **without broadcasting it**, and **only with the active authority**. The approval window is labelled as sign-only and lists every operation. Use this when the caller will handle the signed transaction afterwards and must not use owner authority.

**Parameters:** the same as `bts_signTransaction`. Send `operations`, or a complete `transaction` (optionally with `signers`). With a complete transaction the wallet signs those bytes as-is, does not rewrite the reference block, expiration, fees or `extensions`, and keeps existing signatures.

**Return value:** the same shape as `bts_signTransaction`. `broadcasted` is always `false`. A request that sends `transaction` also returns `signed`, `addedSignatures` and `weightSatisfied`.

**Limits:**

- If an account in this wallet, an account authorized for this origin, or an account that will sign needs owner authority, the call is rejected at once: `此请求只允许使用活跃权限签名` / `This request may only be signed with the active authority`. The wallet does not ask for the owner password and does not use an owner private key.
- If only another account needs owner authority, the wallet does not reject and does not sign for that account. This wallet still signs with the active authority only.
- After the user approves, the wallet returns the signature result and does not send the transaction to a node.
- The approval window shows every operation decoded from the transaction bytes and marks whether this wallet or another account signs it. If the user rejects, nothing is signed.

Preconditions match `bts_signTransaction`: call `bts_requestAccounts` first, and every signing account must be authorized and not watch-only.

## `bts_signAndBroadcast` {#bts_signAndBroadcast}

Uses the **same parameters and the same checks** as `bts_signTransaction`. The only difference is that after the user approves, the wallet broadcasts the signed transaction to the current node.

**Return value:** the same shape; `broadcasted` is `true` after the node accepts the transaction.

This is a write that changes chain state. Call it only after the user clearly clicks “submit / broadcast / send to the chain”, never on load, navigation or a timer. On the test dApp these buttons are marked as broadcast actions and require a click.

If the user rejects the approval window, the transaction is neither signed nor broadcast.

## `bts_signMessage` {#bts_signMessage}

Asks the wallet to sign an arbitrary message with the **current memo key** of an account this origin is allowed to use. This is not a transaction. The wallet does not build, sign or broadcast a BitShares transaction, and it will not use the active or owner key.

The digest is `sha256` of the message bytes. The signature is the same 65-byte graphene compact form bitsharesjs uses for `Signature.signBuffer` / `Signature.sign` (130 hex characters, no `0x` prefix).

**Why the memo key.** A transaction signature is `sign(sha256(chainId || serializedTransaction))` from a key in the active or owner authority. If the wallet signed arbitrary bytes with the active key, a site could pass `chainId || transaction` as the message and receive a signature it can broadcast. The memo key cannot authorize a transfer. Beet's account check accepts a memo key as well as active and owner, so a verifier that follows that rule will accept this signature when `pubkey` equals the account's `options.memo_key`.

The confirm window always opens. Nothing is signed until the user clicks approve. There is no silent or cached approval. If the wallet is locked, the same window asks for the password first and then shows the message. Every `error.message` from this method follows the wallet language. Rejecting returns `用户拒绝了请求` or `The user rejected the request`. Closing the window returns `用户关闭了确认窗口` or `The user closed the confirmation window`. If the window has already found that it cannot sign (for example the memo key is missing), closing it returns that error instead, in the same language. The full list is on the [errors](errors.html) page.

**Parameters:**

```json
{
  "message": "login challenge",
  "encoding": "utf8",
  "account": "1.2.17"
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `message` | string, required | The bytes to sign. With `utf8` (the default) this is the text itself. With `hex` it is an even-length hex string and **no** `0x` prefix; the hex is decoded and those bytes are hashed, not the hex characters |
| `encoding` | `"utf8"` \| `"hex"` | Default `"utf8"`. `"hex"` is for raw bytes. The confirm window shows a hex preview, truncated until the user expands it |
| `account` | string | Optional account id (`1.2.x`) that this origin is already allowed to use. When omitted, the wallet signs with the account `bts_accounts` would return first (the wallet's current account when that account is authorized for this site) |

Limits: the message must be non-empty and at most **8192 bytes** after encoding. A message whose bytes start with the mainnet or testnet chain id is rejected (`该内容以 chain_id 开头,看起来是一笔交易,消息签名已拒绝。请改用 bts_signTransaction`), because those bytes are a transaction signing preimage. Non-printable UTF-8 is accepted and shown as hex, not as garbled text.

**Return value:**

```json
{
  "account": { "id": "1.2.17", "name": "alice" },
  "role": "memo",
  "pubkey": "BTS...",
  "encoding": "utf8",
  "message": "login challenge",
  "bytes": "6c6f67696e206368616c6c656e6765",
  "signature": "…130 hex characters…"
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `account` | `{ id, name }` | The account that signed |
| `role` | `"memo"` | Always the memo key. Owner keys are never used for this method |
| `pubkey` | string | Memo public key that produced the signature (`BTS…` on mainnet, `TEST…` on testnet) |
| `encoding` | `"utf8"` \| `"hex"` | The encoding of `message` |
| `message` | string | The `message` argument, unchanged |
| `bytes` | string | Lowercase hex of the exact bytes that were hashed, no `0x` prefix. Verify against this, not against a re-encoding you are unsure of |
| `signature` | string | 130 hex characters, graphene compact signature, no `0x` prefix |

**Verify** with bitsharesjs (the same check `Signature.verifyBuffer` performs). Also require `pubkey` to equal the account's current `options.memo_key` on the chain you got from `bts_chainId`. A signature from some other key does not prove control of this account.

```js
import { Signature, PublicKey } from 'bitsharesjs';
import { ChainConfig } from 'bitsharesjs-ws';

function verifyCubMessage(result) {
  ChainConfig.setPrefix(result.pubkey.startsWith('TEST') ? 'TEST' : 'BTS');
  const bytes = Buffer.from(result.bytes, 'hex');
  const sig = Signature.fromHex(result.signature);
  const pub = PublicKey.fromPublicKeyString(result.pubkey);
  return !!pub
    && sig.verifyBuffer(bytes, pub)
    && sig.recoverPublicKeyFromBuffer(bytes).toString() === result.pubkey
    && result.role === 'memo';
}
```

For `encoding: "utf8"`, `Buffer.from(result.message, 'utf8')` is the same as `Buffer.from(result.bytes, 'hex')`. For `encoding: "hex"`, hash the decoded bytes (`result.bytes`), not the hex text.

Beet's own `signMessage` wraps the text in a JSON list (`from`, account name, `key`, public key, `time`, text, and sometimes `chain`) and then calls `Signature.signBuffer` on that string. CubWallet signs the bytes you pass. If you need that Beet envelope, build the JSON string yourself and pass it as `message`. This method does not return Beet's `{ signed, payload, signature }` object; it returns the fields above.

**Preconditions:**

- This origin must already be authorized, otherwise `未授权:请先调用 bts_requestAccounts`.
- A watch-only account fails with `账户 <id> 是观察账户,没有私钥,不能签名消息`.
- The wallet must hold the private key for the account's **current on-chain memo public key**. A stored key with a different public key is not enough: `本钱包没有账户 <name> 当前的备注(memo)私钥,无法签名消息`.
- If that memo public key is also listed in the active or owner authority, the window says so. The signature is still over the message only.

The owner key is never decrypted for this method.

## `bts_memoCrypt` {#bts_memoCrypt}

ECDH with an authorized account's memo private key. The private key and seed are never returned to the page. Every call opens a confirmation window showing the site, account, peer and purpose. Rejecting does nothing.

| `action` | Meaning | `peer` | Result |
| --- | --- | --- | --- |
| `encrypt` | Encrypt `text` for the peer | account id `1.2.x` | `{ from, to, nonce, cipher }` with base64 `cipher` |
| `decrypt` | Open a ciphertext | the peer's memo public key | `{ text }` |
| `sealChatKey` | Create an order chat key and encrypt it | account id `1.2.x` | `{ from_key, to_key, nonce, cipher, chatKey }`. `chatKey` is a 64-hex symmetric key, not the memo key |
| `openChatKey` | Open an order chat key | the peer's memo public key | `{ chatKey }` |

If the site is not connected, the error is `未授权:请先调用 bts_requestAccounts`. An older wallet returns `不支持的方法: bts_memoCrypt`.

## `bts_openAccountRekey` {#bts_openAccountRekey}

Opens the extension screen for updating a phrase or private key. The page only asks the wallet to open that screen. It cannot send or receive a phrase, account password, or private key. Inside the extension the user can choose a mnemonic or brain key, an account password or 12-word phrase, or a WIF key. The new keys are stored in the wallet.

**Parameters:** `{ account?: string }`. `account` may be an authorized `1.2.x` id or account name. If omitted, the current authorized account is used.

**Result:** `{ opened: true }`. This only means the extension screen opened. It does not mean the keys were updated.

If the site is not connected, the error is `未授权:请先调用 bts_requestAccounts`. If the wallet is locked, the error is `钱包已锁定`.
