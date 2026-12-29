---
title: Security model
nav: Security model
order: 8
description: The approval window, chain_id and expiration checks, owner-key isolation, and what a dApp never receives.
---

# Security model

CubWallet keeps private keys inside the extension. A web page can only request a signature through the approval window. This page describes the protections a user actually sees, and the boundaries a developer must respect.

## Approval window

`bts_requestAccounts`, `bts_signTransaction` and `bts_signAndBroadcast` all open a dedicated approval window (except `bts_requestAccounts` when the origin is already authorized and the wallet is unlocked).

For a signing request, the window is filled from a **decode of the transaction bytes** plus chain lookups, not by showing the JSON the dApp sent. Accounts are resolved to names when possible, assets to symbols and precision, memos are decrypted when the wallet can, and a pool swap is re-quoted against the current pool and compared with `min_to_receive`. High-risk operations (for example changing authorities, or approving a proposal that does) require extra confirmation.

The user can reject or close the window. Without that confirmation, nothing is signed and nothing is broadcast.

## Message signatures are not transactions

`bts_signMessage` opens the same kind of approval window. The window shows the site origin, the account, the memo key, and the message (plain text, or a hex preview when the bytes are not safe to show as text). It states that the request is not a transaction and will not be broadcast, and that the signature proves control of the key and can be used to log in or authorize an action.

The wallet signs with the account's current memo private key. It does not use the active key, and it does not decrypt the owner key. A message whose bytes start with a chain id is rejected, because that byte string is what a transaction signature covers. Every request needs a click; a previous approval is not reused.

An origin may have only one pending request at a time; a request times out after 5 minutes. Pending records live in the service worker's memory: the approval window pings the worker while it is open, so it is normally not recycled; if the browser does discard the worker anyway, the request is gone and the dApp must start again. The unlocked state is not affected by the worker being recycled; it lasts until the auto-lock time.

## chain_id and expiration

Before signing, the wallet reads `get_chain_id` and the dynamic global properties from the current node, and checks that:

1. The node's chain id is exactly the wallet's current network. This stops a mainnet wallet from signing a testnet transaction, or from using the wrong node.
2. The transaction expiration is after the head-block time and after local now.
3. The expiration is no more than 1 day after the head block (the usual chain limit) and no more than **1 hour** after it (the wallet's own, stricter limit). A malicious page therefore cannot leave a long-lived signed transaction around.

The wallet sets the transaction expiration to about 10 minutes after the head block; the dApp cannot choose this value. Operation-level deadlines, such as a limit order's `expiration`, are still provided by the dApp and shown in the approval window.

## Seed phrase

A new wallet can store one seed phrase and derive several accounts from it. The seed is kept in an encrypted blob separate from the main vault, the owner keys and the per-account backup phrases. A normal unlock **does not** decrypt it. Generation, decryption and derivation happen only in the extension background. Viewing the seed asks for the wallet password again and a risk confirmation; the words hide after about 30 seconds.

A web page or dApp never receives the seed, the account index or the fingerprint. `bts_accounts` still returns only the account id and account name.

If the on-chain active authority has been replaced with a key this wallet does not have, the account is marked “Active authority changed”. The on-chain account is still there; the local derivation simply no longer matches the current authority. The wallet does not change on-chain authorities by itself.

## The owner key is never available to dApps

The owner private key is stored in a vault separate from the main wallet blob. A normal unlock **does not** decrypt it. There is no dApp method to export, read or use the owner key directly.

Only when a transaction actually needs owner authority (for example changing the owner authority, approving a proposal with the owner role, or using the owner key because the wallet has no active key for that account) does the approval window require:

1. the user to type the account name;
2. the user to enter the wallet password again.

After signing, the owner key is wiped from memory. Without those two steps, signing does not proceed.

## Origin and injection scope

The origin the wallet sees is `port.sender.origin`, filled in by the browser. The page cannot forge it. Only https origins, plus `http://localhost` and `http://127.0.0.1` on the local machine, can connect, and only as a top-level page. Iframes and `file://` cannot.

Permissions are stored per origin and network. The user can revoke a site from the wallet settings, or connect / disconnect just the current account from the wallet popup. A page only sees the accounts authorized for it: when the wallet switches to an unauthorized account the page is not notified and does not learn about that account. The extension's internal message API accepts calls only from extension pages; a web page that sends `chrome.runtime` messages is rejected.

## Watch-only accounts and permission scope

A watch-only account can appear in the connect window and in `bts_accounts`, but it cannot sign. Any account that must sign or encrypt a memo has to be authorized for **this origin** and must have the corresponding private key in the wallet. The wallet will not sign with a key of an account that this site was not granted, and will not use a public key that does not belong to an authorized account.

## What developers should do

- Call methods that open an approval window or broadcast only in response to a user click.
- Describe the on-chain operation in your own UI; do not rely on the user only reading the wallet window.
- Treat reject, close and timeout as a cancelled action, not as a program error.
- Never ask the user to paste a private key, backup phrase or password into the page. CubWallet will not give those to the page either.
