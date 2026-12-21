---
title: 操作类型
nav: 操作类型
order: 6
description: 传给 bts_signAndBroadcast / bts_signTransaction 的 operations 格式、限制，以及转账、挂单、流动池兑换、提案等示例。
---

# 操作类型

`bts_signTransaction` 和 `bts_signAndBroadcast` 接收 `params.operations`，或接收已经构造好的 `params.transaction`。只传操作时，钱包在本地把操作序列化成交易字节，向节点补全手续费和引用区块，然后弹出确认窗口。传入完整交易时，引用区块、过期时间和手续费保持原样。

## 格式与限制

每个操作是一个二元组：`[类型, 数据]`。

- 类型推荐用**名称字符串**（`"transfer"`），也可以用协议编号（`0`）。
- 数据是该操作的字段对象。账户字段要填账户 id（`1.2.x`），资产字段要填资产 id（`1.3.x`）和按精度换算后的整数字符串。
- 一笔交易最多 **2100** 个操作；`proposal_create` 里每一层 `proposed_ops` 同样最多 2100 个。
- 提案最多嵌套 **3** 层。
- 数组不能为空。
- **虚拟操作**（由链在成交、退款等时候自动生成）不能签名，钱包会直接拒绝。

手续费：可以省略 `fee`，或把 `fee.amount` 设为 `"0"`，钱包会向节点查询所需手续费并填上。如果 dApp 填写了非 0 的手续费，钱包会保留该值（仍须通过后续的序列化和链上检查）。

交易级字段由钱包填写，dApp 不用传：

- `ref_block_num` / `ref_block_prefix`：来自当前头块；
- 交易 `expiration`：头块时间加 **10 分钟**（UTC，无时区后缀）。这与限价单自己的 `expiration` 字段不是一回事。

钱包在签名前还会检查：节点的 `chain_id` 必须等于当前网络；交易过期时间必须在头块之后，且不得超过头块后 1 小时（比链上通常允许的 1 天更严）。这些检查通过后才会允许用户确认。

## 明文备注

以下操作可以把 `memo`（`htlc_create` 则是 `extensions.memo`）写成普通字符串，或 `{ "plaintext": "…" }`。钱包在 service worker 里用发送方**当前链上 memo 公钥**对应的私钥加密，确认窗口展示解密后的明文：

- `transfer`
- `override_transfer`
- `asset_issue`
- `withdraw_permission_claim`
- `htlc_create`（`extensions.memo`）

其它操作如果带明文 `memo`，会报错：`<操作名> 不支持明文备注`。备注最多 2048 字节。若钱包没有该账户当前的 memo 私钥，会拒绝并说明原因。已经是 `{ from, to, nonce, message }` 结构的加密备注会原样保留。

页面里用于解析账户名、资产符号的公共节点只是为了填表方便。**最终以钱包确认窗口里从交易字节解码出的内容为准。**

## 示例

下面这些示例都可以直接交给 `bts_signTransaction`。请把 `1.2.x` 换成已授权账户，并把示例里的对象 id 换成链上真实存在的对象。金额均为最小单位整数。

### 转账 `transfer` {#transfer}

```json
[["transfer", {
  "from": "1.2.100",
  "to": "1.2.17",
  "amount": { "amount": "100000", "asset_id": "1.3.0" },
  "memo": "order #123",
  "extensions": []
}]]
```

主网 BTS（`1.3.0`）精度为 5，`100000` 表示 1.00000 BTS。

### 限价挂单 `limit_order_create` {#limit_order_create}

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

这里的 `expiration` 是**挂单**的有效期，不是交易过期时间。可选的 `extensions.on_fill` 用于成交后自动挂止盈单，需要时再加。

### 撤单 `limit_order_cancel` {#limit_order_cancel}

```json
[["limit_order_cancel", {
  "fee_paying_account": "1.2.100",
  "order": "1.7.123456",
  "extensions": []
}]]
```

### 流动池兑换 `liquidity_pool_exchange` {#liquidity_pool_exchange}

```json
[["liquidity_pool_exchange", {
  "account": "1.2.100",
  "pool": "1.19.2",
  "amount_to_sell": { "amount": "100000", "asset_id": "1.3.0" },
  "min_to_receive": { "amount": "1", "asset_id": "1.3.113" },
  "extensions": []
}]]
```

确认窗口会按链上当前池状态重新报价，并和 `min_to_receive` 比较。

### 流动池注资 / 撤资 {#liquidity_pool_deposit}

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

### 创建提案 `proposal_create` {#proposal_create}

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

`proposed_ops` 也可以写成 `[{ "op": ["transfer", { … }] }]`，钱包会规范成这种包装形式。创建提案本身通常只需要提案发起人的 active 权限；被嵌套操作涉及的账户要在后续的 `proposal_update` 里批准。嵌套修改 owner 权限这类操作，确认窗口会按最高风险提示，并要求额外确认。

### 批准 / 删除提案 {#proposal_update}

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

钱包会查询提案的链上内容，并在确认窗口展示内部操作。若批准需要 owner 权限，用户必须在确认窗口输入账户名并再次输入钱包密码。

### 升级终身会员 `account_upgrade` {#account_upgrade}

```json
[["account_upgrade", {
  "account_to_upgrade": "1.2.100",
  "upgrade_to_lifetime_member": true,
  "extensions": []
}]]
```

## 全部操作 {#all-ops}

钱包按当前 BitShares-Core 协议实现了编号 0–77 的操作（含序列化）。下表由源码生成。标为“虚拟”的 7 种不能提交。

{{OPS_TABLE}}

未列出或未知的类型一律拒绝：`不支持的操作类型: <类型>(未知操作一律拒绝)`。
