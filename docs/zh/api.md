---
title: API 参考
nav: API 参考
order: 4
description: bts_chainId、bts_accounts、bts_requestAccounts、bts_signTransaction、bts_signAndBroadcast 的参数、返回值和错误。
---

# API 参考

所有方法都通过同一个入口调用：

```js
const result = await window.bitshares.request({ method, params });
```

- `method` 必须是字符串，否则 Promise 会以错误 `method required` 拒绝。
- `params` 可选。下面四个方法里，只有签名类方法会读取 `params.operations`。
- 成功时 resolve 为该方法的返回值；失败时 reject 一个 `Error`，**只有 `message` 字符串，没有数字错误码**。完整错误列表见 [错误](errors.html)。
- 未知方法会返回：`不支持的方法: <method>`。

当前实现的方法只有下面四个。

## `bts_chainId` {#bts_chainId}

返回钱包**当前选中**网络的 chain id 和网络标识。dApp 不能通过接口切换网络，只能读取。用户在钱包里切换网络后，会收到 [`chainChanged`](events.html#chainChanged)。

**参数：** 无（传入的 `params` 会被忽略）。

**返回值：**

```json
{
  "chainId": "4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8",
  "network": "mainnet"
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `chainId` | `string` | 64 位十六进制 chain id（不加 `0x`） |
| `network` | `"mainnet"` \| `"testnet"` | 钱包内部网络 id |

主网和测试网的具体数值见 [主网与测试网](networks.html)。不需要先连接账户就可以调用。

## `bts_accounts` {#bts_accounts}

返回**当前 origin、当前网络**下，用户已经授权给本站的账户。不会弹出确认窗口。

**参数：** 无。

**返回值：** `{ id, name }[]`。例如：

```json
[
  { "id": "1.2.0", "name": "committee-account" }
]
```

**顺序：** 钱包当前账户如果已授权给本站，就排在第一位，其余账户按用户最近使用的先后排列；当前账户没有授权给本站时，只返回已授权账户，顺序保持不变（第一项仍是用户最近用过的那个已授权账户）。所以 `accounts[0]` 就是用户正在用的账户。页面刷新后也是如此。用户在钱包里切换账户时，页面会收到 [`accountsChanged`](events.html#accountsChanged)。

以下情况都会返回空数组 `[]`，而不是报错：

- 用户还没有对这个站点授权；
- 钱包当前是锁定状态（即使以前授权过）；
- 用户切换到了另一个网络，而该网络下没有授权给本站的账户。

授权按“站点 origin + 网络”分别存储。主网授权过的账户，到测试网不会自动出现。

## `bts_requestAccounts` {#bts_requestAccounts}

请求用户把当前网络中的钱包账户授权给本站点。

**参数：** 无。dApp 不能在请求里指定要哪个账户，账户由用户在确认窗口里勾选。

**返回值：** 与 `bts_accounts` 相同，`{ id, name }[]`，钱包当前账户（若已授权）排第一。确认窗口里默认勾选的也是钱包当前账户。

**行为：**

1. 如果本站在当前网络已有授权账户，**并且钱包已解锁**，立即返回这些账户，不弹窗。
2. 否则打开连接确认窗口。窗口里列出当前网络的钱包账户（包括观察账户）。用户必须至少选择一个账户。
3. 用户确认后，授权被写入扩展存储，Promise resolve 为所选账户。
4. 用户点击拒绝，错误为 `用户拒绝了请求`；直接关闭窗口，错误为 `用户关闭了确认窗口`；超过 5 分钟未处理，错误为 `请求超时`。

同一站点在同一时刻只能有一个待确认请求，否则会得到 `该站点已有待处理的请求`。全钱包最多 5 个待确认请求，否则为 `待处理请求过多`。

观察账户可以被授权（会出现在 `bts_accounts` 里），但不能用于签名。对它们调用签名方法会得到 `账户 <id> 在钱包中没有私钥`。

撤销授权只能由用户在钱包设置里完成，dApp 没有撤销方法。页面上的“断开”只是丢弃本页缓存的账户列表，不会改变钱包里的授权。

## `bts_signTransaction` {#bts_signTransaction}

构造并签名一笔交易，**不广播**。确认窗口会标明这是“只签名”。适用于预览、调试，或由你自己决定何时把签好的交易交给节点。

**参数：**

```json
{
  "operations": [
    ["transfer", { "from": "1.2.0", "to": "1.2.17", "amount": { "amount": "1", "asset_id": "1.3.0" }, "extensions": [] }]
  ]
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `operations` | 数组，长度 1–2100 | 每个元素是 `[类型, 数据]`。类型可以是操作名字符串（推荐，例如 `"transfer"`）或数字 id（例如 `0`） |

不要传 `ref_block_num`、`ref_block_prefix`、交易级 `expiration` 或 `signatures`：钱包会忽略交易外壳，只使用 `operations`。手续费、引用区块和交易过期时间由钱包补全。操作字段的格式见 [操作类型](operations.html)。

**返回值：**

```json
{
  "txid": "…64 位十六进制…",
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

`expiration` 是链上使用的 UTC 时间，没有时区后缀（`YYYY-MM-DDTHH:MM:SS`）。

**前置条件：**

- 必须先通过 `bts_requestAccounts` 完成本站授权，否则：`未授权:请先调用 bts_requestAccounts`。
- 操作中需要签名或加密备注的账户，必须已授权给本站，且在钱包里有对应私钥（不能是观察账户）。

调用后会打开确认窗口。窗口展示的内容来自对交易字节的解码和链上查询（账户名、资产符号、备注明文、流动池报价、风险提示等），不是把你传入的 JSON 直接显示出来。

## `bts_signAndBroadcast` {#bts_signAndBroadcast}

与 `bts_signTransaction` 使用**同一套参数和同一套校验**，区别只有：用户确认后，钱包会把签好的交易广播到当前节点。

**返回值：** 形状相同，成功广播后 `broadcasted` 为 `true`。

这是会改变链上状态的写操作。请只在用户明确点击“提交 / 广播 / 确认上链”之后调用，不要在页面加载、路由切换或轮询里自动调用。测试页上这类按钮都标成了“会广播”。

如果用户在确认窗口拒绝，交易不会被签名，也不会广播。
