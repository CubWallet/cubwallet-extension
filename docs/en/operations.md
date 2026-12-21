---
title: Operation types
nav: Operation types
order: 6
description: Format and limits for operations passed to bts_signAndBroadcast / bts_signTransaction, with examples for transfer, orders, pool swaps and proposals.
---

# Operation types

`bts_signTransaction` and `bts_signAndBroadcast` accept `params.operations`, or a complete `params.transaction`. With operations only, the wallet serializes them, asks the node for fees and a reference block, then opens the approval window. With a complete transaction, the reference block, expiration and fees stay unchanged.

## Format and limits

Each operation is a pair: `[type, data]`.

- The type should be a **name string** (`"transfer"`). A numeric protocol id (`0`) also works.
- `data` is the operation's field object. Account fields must be account ids (`1.2.x`). Asset fields must be asset ids (`1.3.x`) plus integer strings in the asset's smallest unit.
- A transaction may contain at most **2100** operations; each level of `proposal_create.proposed_ops` has the same limit of 2100.
- Proposals may nest at most **3** levels.
- The array must not be empty.
- **Virtual operations** (produced by the chain on fills, refunds and similar) cannot be signed; the wallet rejects them.

Fees: you may omit `fee`, or set `fee.amount` to `"0"`. The wallet then queries the required fee and fills it in. If you set a non-zero fee, the wallet keeps that value (it must still pass serialization and later chain checks).

The wallet fills in the transaction envelope; do not send:

- `ref_block_num` / `ref_block_prefix` (taken from the current head block);
- transaction `expiration` (head-block time plus **10 minutes**, UTC, no zone suffix). This is not the same field as a limit order's own `expiration`.

Before signing, the wallet also checks that the node's `chain_id` equals the selected network, and that the transaction expiration is after the head block and no more than 1 hour ahead (stricter than the usual 1-day chain limit). The user can confirm only after these checks pass.

## Plaintext memos

For the operations below you may set `memo` (`extensions.memo` on `htlc_create`) to a plain string, or to `{ "plaintext": "…" }`. The wallet encrypts it in the service worker with the private key that matches the sender's **current on-chain memo public key**. The approval window shows the decrypted text:

- `transfer`
- `override_transfer`
- `asset_issue`
- `withdraw_permission_claim`
- `htlc_create` (`extensions.memo`)

A plaintext `memo` on any other operation fails with `<operation> 不支持明文备注`. The memo may be at most 2048 bytes. If the wallet does not hold the current memo key for that account, the request is rejected with an explanatory message. A memo that is already `{ from, to, nonce, message }` is left as-is.

A public node that a page uses to resolve names and symbols is only a convenience for filling forms. **The approval window, decoded from the transaction bytes, is authoritative.**

## Examples

The following examples can be passed to `bts_signTransaction` as-is. Replace `1.2.x` with an authorized account, and replace sample object ids with objects that exist on the current chain. Amounts are integers in the smallest unit.

### Transfer `transfer` {#transfer}

```json
[["transfer", {
  "from": "1.2.100",
  "to": "1.2.17",
  "amount": { "amount": "100000", "asset_id": "1.3.0" },
  "memo": "order #123",
  "extensions": []
}]]
```

Mainnet BTS (`1.3.0`) has precision 5, so `100000` means 1.00000 BTS.

### Limit order `limit_order_create` {#limit_order_create}

```json
[["limit_order_create", {
  "seller": "1.2.100",
  "amount_to_sell": { "amount": "100000", "asset_id": "1.3.0" },
  "min_to_receive": { "amount": "5", "asset_id": "1.3.113" },
  "expiration": "2030-01-01T00:00:00",
  "fill_or_kill": false,
  "extensions": []
}]]
```

This `expiration` is the **order's** lifetime, not the transaction expiration. An optional `extensions.on_fill` can place a take-profit order after a fill; add it only when you need it.

### Cancel order `limit_order_cancel` {#limit_order_cancel}

```json
[["limit_order_cancel", {
  "fee_paying_account": "1.2.100",
  "order": "1.7.123456",
  "extensions": []
}]]
```

### Pool swap `liquidity_pool_exchange` {#liquidity_pool_exchange}

```json
[["liquidity_pool_exchange", {
  "account": "1.2.100",
  "pool": "1.19.2",
  "amount_to_sell": { "amount": "100000", "asset_id": "1.3.0" },
  "min_to_receive": { "amount": "1", "asset_id": "1.3.113" },
  "extensions": []
}]]
```

The approval window re-quotes against the current on-chain pool and compares the result with `min_to_receive`.

### Pool deposit / withdraw {#liquidity_pool_deposit}

```json
[["liquidity_pool_deposit", {
  "account": "1.2.100",
  "pool": "1.19.3",
  "amount_a": { "amount": "100000", "asset_id": "1.3.0" },
  "amount_b": { "amount": "10", "asset_id": "1.3.113" },
  "extensions": []
}]]
```

```json
[["liquidity_pool_withdraw", {
  "account": "1.2.100",
  "pool": "1.19.3",
  "share_amount": { "amount": "100", "asset_id": "1.3.1000" },
  "extensions": []
}]]
```

### Create a proposal `proposal_create` {#proposal_create}

```json
[["proposal_create", {
  "fee_paying_account": "1.2.100",
  "expiration_time": "2030-01-01T00:00:00",
  "proposed_ops": [
    ["transfer", {
      "from": "1.2.100",
      "to": "1.2.17",
      "amount": { "amount": "12345", "asset_id": "1.3.0" },
      "extensions": []
    }]
  ],
  "extensions": []
}]]
```

`proposed_ops` may also be written as `[{ "op": ["transfer", { … }] }]`. The wallet normalizes to that wrapped form. Creating a proposal usually needs only the proposer's active authority; accounts affected by the inner operations approve later with `proposal_update`. If a nested operation would change owner authority, the approval window uses the highest risk level and asks for extra confirmation.

### Approve or delete a proposal {#proposal_update}

```json
[["proposal_update", {
  "fee_paying_account": "1.2.100",
  "proposal": "1.10.100",
  "active_approvals_to_add": ["1.2.100"],
  "active_approvals_to_remove": [],
  "owner_approvals_to_add": [],
  "owner_approvals_to_remove": [],
  "key_approvals_to_add": [],
  "key_approvals_to_remove": [],
  "extensions": []
}]]
```

```json
[["proposal_delete", {
  "fee_paying_account": "1.2.100",
  "using_owner_authority": false,
  "proposal": "1.10.100",
  "extensions": []
}]]
```

The wallet loads the proposal from the chain and shows the inner operations in the approval window. If owner authority is required, the user must type the account name and re-enter the wallet password.

### Lifetime-member upgrade `account_upgrade` {#account_upgrade}

```json
[["account_upgrade", {
  "account_to_upgrade": "1.2.100",
  "upgrade_to_lifetime_member": true,
  "extensions": []
}]]
```

## All operations {#all-ops}

The wallet implements operations 0–77 of the current BitShares-Core protocol, including serialization. The table below is generated from the source. The 7 virtual operations cannot be submitted.

{{OPS_TABLE}}

Unknown types are always rejected: `不支持的操作类型: <type>(未知操作一律拒绝)`.
