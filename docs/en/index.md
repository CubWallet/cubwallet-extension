---
title: Introduction
nav: Introduction
order: 1
description: CubWallet injects window.bitshares so a dApp can read accounts and sign BitShares transactions after the user confirms.
---

# CubWallet developer docs

CubWallet (小熊钱包) is a BitShares wallet for Chrome. It injects a read-only `window.bitshares` object into web pages. A dApp uses that object to request account access, read the current network, and — after the user confirms — sign or broadcast a transaction.

These pages document **the API the extension actually implements**, as read from the source. Methods or events that do not exist are not described here. The API matches CubWallet 0.17 and this branch.

## What you can do

- Detect the injected provider and recognize CubWallet (with a compatibility flag for the previous name).
- Read the current network's `chainId`.
- Ask the user to authorize this origin to use their accounts.
- Submit 1 to 10 BitShares operations. The wallet fills in fees, the reference block and the transaction expiration, then opens an approval window. You can sign only, or sign and broadcast.
- Ask the user to sign a message with the account's memo key. The signature is not a transaction and is not broadcast.
- Listen for lock, unlock and network changes.

## What you cannot do

A page **cannot** read private keys, the backup phrase or the owner key, and it cannot sign without the user confirming in the wallet. The owner key is stored in a separate encrypted vault and is not decrypted on a normal unlock. The wallet uses it only after the user re-enters the wallet password and types the account name in the approval window.

The provider is injected only on **https** origins and on **http://localhost** / **http://127.0.0.1**, and only in the **top-level** frame. Opening a file with `file://`, or embedding the page in an iframe, will not see the wallet.

## Next steps

1. [Quickstart](quickstart.html): copy-paste connect and sign-only transfer code.
2. [Detect the wallet](detect.html): `window.bitshares`, `isCubWallet` and `bitshares#initialized`.
3. [API reference](api.html): parameters, return values and errors for every RPC method.
4. Exercise each method and the common operations on the [test dApp](/test-dapp/).

TypeScript typings: [bitshares-provider.d.ts](bitshares-provider.d.ts).
