---
title: API 参考
nav: API 参考
order: 4
description: bts_chainId、bts_accounts、bts_requestAccounts、bts_signTransaction、bts_signActiveTransaction、bts_signAndBroadcast、bts_signMessage 的参数、返回值和错误。
---

# API 参考

所有方法都通过同一个入口调用：

```js
const result = await window.bitshares.request({ method, params });
```

- `method` 必须是字符串，否则 Promise 会以错误 `method required` 拒绝。
- `params` 可选。`bts_signTransaction`、`bts_signActiveTransaction` 和 `bts_signAndBroadcast` 读取 `params.operations`，或读取完整的 `params.transaction`（可附带 `params.signers`）。`bts_signMessage` 读取 `params.message`，以及可选的 `encoding` 和 `account`。
- 成功时 resolve 为该方法的返回值；失败时 reject 一个 `Error`，**只有 `message` 字符串，没有数字错误码**。完整错误列表见 [错误](errors.html)。
- 未知方法会返回：`不支持的方法: <method>`。

当前实现的方法见下面各节。

## `bts_chainId` {#bts_chainId}

返回钱包**当前选中**网络的 chain id 和网络标识。dApp 不能通过接口切换网络，只能读取。用户在钱包里切换网络后，会收到 [`chainChanged`](events.html#chainChanged)。

**参数：** 无（传入的 `params` 会被忽略）。

**返回值：**

```json
{
  "chainId": "4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8",
  "network": "mainnet",
  "node": "wss://api.bitshares.dev"
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `chainId` | `string` | 64 位十六进制 chain id（不加 `0x`） |
| `network` | `"mainnet"` \| `"testnet"` | 钱包内部网络 id |
| `node` | `string`（可选） | 钱包当前网络正在使用或已配置的节点。仅在地址为合法 `ws://` 或 `wss://` 时返回 |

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
| `operations` | 数组，长度 1–50 | 每个元素是 `[类型, 数据]`。类型可以是操作名字符串（推荐，例如 `"transfer"`）或数字 id（例如 `0`） |

只传 `operations` 时，不要传 `ref_block_num`、`ref_block_prefix`、交易级 `expiration` 或 `signatures`：钱包会忽略交易外壳，只使用 `operations`。手续费、引用区块和交易过期时间由钱包补全。操作字段的格式见 [操作类型](operations.html)。

也可以传入已经构造好的完整交易。此时钱包按原字节签名，不改引用区块、过期时间、操作里的手续费或 `extensions`：

```json
{
  "transaction": {
    "ref_block_num": 12345,
    "ref_block_prefix": 67890,
    "expiration": "2026-12-01T03:00:00",
    "operations": [],
    "extensions": [],
    "signatures": ["…已有签名…"]
  },
  "signers": ["1.2.17"]
}
```

`signers` 可选。传入时只能使用这些已授权、非观察账户；省略时，钱包从本站已授权的非观察账户里匹配能提供权重的成员，包括多签账户 `account_auths` 中的成员。

**返回值：**

只传 `operations` 时，返回格式保持不变：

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

传入 `transaction` 时，返回值同时包含 `signed` 与 `signed_transaction`，二者是同一份合并去重后的已签名交易（保留原有签名顺序）：

```json
{
  "signed": { "ref_block_num": 12345, "ref_block_prefix": 67890, "expiration": "2026-12-01T03:00:00", "operations": [], "extensions": [], "signatures": ["…"] },
  "signed_transaction": { "ref_block_num": 12345, "ref_block_prefix": 67890, "expiration": "2026-12-01T03:00:00", "operations": [], "extensions": [], "signatures": ["…"] },
  "txid": "…64 位十六进制…",
  "addedSignatures": ["…本次新签名…"],
  "weightSatisfied": false,
  "broadcasted": false
}
```

`expiration` 是链上使用的 UTC 时间，没有时区后缀（`YYYY-MM-DDTHH:MM:SS`）。

**前置条件：**

- 必须先通过 `bts_requestAccounts` 完成本站授权，否则：`未授权:请先调用 bts_requestAccounts`。
- 操作中需要签名或加密备注的账户，必须已授权给本站，且在钱包里有对应私钥（不能是观察账户）。若该账户是多签账户，只要本站已授权的非观察成员能按链上 `active` / `owner` 权限提供权重，也可以签名。

调用后会打开确认窗口。窗口展示的内容来自对交易字节的解码和链上查询（账户名、资产符号、备注明文、流动池报价、风险提示等），不是把你传入的 JSON 直接显示出来。

## `bts_signActiveTransaction` {#bts_signActiveTransaction}

构造并签名一笔交易，**不广播**，并且**只用活跃权限**。确认窗口会标明这是“只签名”，并列出每一个操作。适用于需要把签好的交易交给调用方继续处理、且不能动用 owner 权限的场景。

**参数：** 与 `bts_signTransaction` 相同。可传 `operations`，或传完整的 `transaction`（可附带 `signers`）。传入完整交易时，钱包按原字节签名，不改引用区块、过期时间、手续费或 `extensions`，并保留已有签名。

**返回值：** 与 `bts_signTransaction` 相同，`broadcasted` 始终为 `false`。传入 `transaction` 时同样返回 `signed`、`addedSignatures` 和 `weightSatisfied`。

**限制：**

- 若本钱包中的账户、已授权给本站的账户，或本次将要签名的账户需要 owner 权限，立即拒绝：`此请求只允许使用活跃权限签名`。钱包不会弹出 owner 密码框，也不会使用 owner 私钥。
- 若只有其他账户需要 owner 权限，钱包不拒绝，也不替那些账户签名；本钱包仍只用活跃权限签名。
- 用户确认后只返回签名结果，钱包不会把交易发到节点。
- 确认窗口会展示从交易字节解码出的每一个操作，并标明该操作由本钱包签名还是由其他账户签名。用户拒绝则不会签名。

前置条件与 `bts_signTransaction` 相同：须先 `bts_requestAccounts`，签名账户须已授权且不是观察账户。

## `bts_signAndBroadcast` {#bts_signAndBroadcast}

与 `bts_signTransaction` 使用**同一套参数和同一套校验**，区别只有：用户确认后，钱包会把签好的交易广播到当前节点。

**返回值：** 形状相同，成功广播后 `broadcasted` 为 `true`。

这是会改变链上状态的写操作。请只在用户明确点击“提交 / 广播 / 确认上链”之后调用，不要在页面加载、路由切换或轮询里自动调用。测试页上这类按钮都标成了“会广播”。

如果用户在确认窗口拒绝，交易不会被签名，也不会广播。

## `bts_signMessage` {#bts_signMessage}

请钱包用某个已授权账户的**当前备注（memo）私钥**对一条任意消息签名。这不是交易。钱包不会构造、签名或广播 BitShares 交易，也不会使用 active 或 owner 私钥。

摘要是消息字节的 `sha256`。签名是 bitsharesjs 里 `Signature.signBuffer` / `Signature.sign` 使用的 65 字节 graphene 紧凑格式（130 位十六进制，不加 `0x`）。

**为什么用备注密钥。** 交易签名是用 active 或 owner 权限里的密钥对 `sha256(chainId || 序列化后的交易)` 签名。如果用 active 私钥给任意字节签名，站点就可以把 `chainId || 交易字节` 当成“消息”交给钱包，拿回一张可以广播的交易签名。备注私钥不能授权转账。Beet 在核对账户时接受 active、owner 和 memo 三种公钥，因此按这个规则验证时，只要 `pubkey` 等于账户当前的 `options.memo_key`，这条签名就是有效的。

确认窗口每次都会打开。用户点同意之前不会签名，也没有静默或记住的同意。钱包如果锁着，同一个窗口会先要求输入密码，再显示消息。这个方法返回的每一条 `error.message` 都跟随钱包语言。用户拒绝时是 `用户拒绝了请求` 或 `The user rejected the request`；直接关闭窗口时是 `用户关闭了确认窗口` 或 `The user closed the confirmation window`。如果窗口已经确定签不了（例如没有备注私钥），关闭窗口会返回那个具体错误，语言相同。完整列表见 [错误](errors.html)。

**参数：**

```json
{
  "message": "login challenge",
  "encoding": "utf8",
  "account": "1.2.17"
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `message` | 字符串，必填 | 要签名的内容。`utf8`（默认）时就是这段文字本身。`hex` 时必须是偶数长度的十六进制，**不要**加 `0x`；钱包先把十六进制解成字节，再对字节做哈希，而不是对十六进制那串字符做哈希 |
| `encoding` | `"utf8"` \| `"hex"` | 默认 `"utf8"`。`hex` 用来传原始字节。确认窗口会显示十六进制预览，过长时先截断，用户可以展开 |
| `account` | 字符串 | 可选，必须是本站已授权的账户 id（`1.2.x`）。省略时，钱包用 `bts_accounts` 会排在第一位的那个账户（钱包当前账户如果已授权给本站，就是它） |

限制：消息编码后不能为空，最多 **8192 字节**。字节以主网或测试网 chain id 开头的内容会被拒绝（`该内容以 chain_id 开头,看起来是一笔交易,消息签名已拒绝。请改用 bts_signTransaction`），因为那就是交易签名的原文。不可打印的 UTF-8 可以签，窗口会改用十六进制显示，避免乱码。

**返回值：**

```json
{
  "account": { "id": "1.2.17", "name": "alice" },
  "role": "memo",
  "pubkey": "BTS...",
  "encoding": "utf8",
  "message": "login challenge",
  "bytes": "6c6f67696e206368616c6c656e6765",
  "signature": "…130 位十六进制…"
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `account` | `{ id, name }` | 签名的账户 |
| `role` | `"memo"` | 始终是备注密钥。这个方法不会动用 owner 私钥 |
| `pubkey` | 字符串 | 产生这条签名的备注公钥（主网 `BTS…`，测试网 `TEST…`） |
| `encoding` | `"utf8"` \| `"hex"` | `message` 的编码 |
| `message` | 字符串 | 调用时传入的 `message`，原样返回 |
| `bytes` | 字符串 | 实际被哈希的字节，小写十六进制，无 `0x`。验证时用它，不要自己再猜编码 |
| `signature` | 字符串 | 130 位十六进制的 graphene 紧凑签名，无 `0x` |

**验证**使用 bitsharesjs（也就是 `Signature.verifyBuffer` 做的那件事）。还要把 `pubkey` 和 `bts_chainId` 对应那条链上该账户当前的 `options.memo_key` 比对。别的密钥签出来的结果不能证明你控制这个账户。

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

`encoding` 为 `"utf8"` 时，`Buffer.from(result.message, 'utf8')` 与 `Buffer.from(result.bytes, 'hex')` 相同。`encoding` 为 `"hex"` 时，要对解码后的字节（`result.bytes`）做哈希，而不是对十六进制文本做哈希。

Beet 自己的 `signMessage` 会先把文字包进一个 JSON 数组（`from`、账户名、`key`、公钥、`time`、正文，有时还有 `chain`），再对这个字符串调用 `Signature.signBuffer`。CubWallet 签的是你传入的字节。如果你需要 Beet 那种信封，请自己拼好 JSON 字符串，当作 `message` 传入。本方法不返回 Beet 的 `{ signed, payload, signature }`，只返回上面这些字段。

**前置条件：**

- 必须先完成本站授权，否则：`未授权:请先调用 bts_requestAccounts`。
- 观察账户会得到 `账户 <id> 是观察账户,没有私钥,不能签名消息`。
- 钱包必须持有该账户**当前链上备注公钥**对应的私钥。只存着一把公钥对不上的密钥是不够的：`本钱包没有账户 <name> 当前的备注(memo)私钥,无法签名消息`。
- 如果这条备注公钥同时也出现在 active 或 owner 权限里，确认窗口会额外提示。签名覆盖的仍然只是这条消息。

这个方法不会解密 owner 私钥。

## `bts_memoCrypt` {#bts_memoCrypt}

用已授权账户的备注私钥做 ECDH，加密或解密一段内容。私钥和种子不会返回给网页。每次调用都会弹出确认窗口，上面有网站、账户、对方和用途。拒绝则不做。

`action`：

| 值 | 作用 | `peer` | 返回 |
| --- | --- | --- | --- |
| `encrypt` | 把 `text` 加密给对方 | 对方账户 `1.2.x` | `{ from, to, nonce, cipher }`，`cipher` 为 base64 |
| `decrypt` | 解开对方发来的密文 | 对方备注公钥 | `{ text }` |
| `sealChatKey` | 生成订单聊天密钥并加密给对方 | 对方账户 `1.2.x` | `{ from_key, to_key, nonce, cipher, chatKey }`。`chatKey` 是 64 位十六进制的对称密钥，不是备注私钥 |
| `openChatKey` | 解开订单聊天密钥 | 对方备注公钥 | `{ chatKey }` |

未连接本站时返回 `未授权:请先调用 bts_requestAccounts`。旧钱包没有这个方法时返回 `不支持的方法: bts_memoCrypt`。

## `bts_openAccountRekey` {#bts_openAccountRekey}

打开扩展里的「更新助记词或私钥」界面。网页只请求打开这个界面，不能传入或取回助记词、账户密码或私钥。用户在扩展里选择助记词 / 脑密钥、账户密码 / 12 词，或私钥 WIF。新密钥保存在钱包中。

**参数：** `{ account?: string }`。`account` 可以是已授权账户的 `1.2.x` 或账户名。省略时使用当前已授权账户。

**返回值：** `{ opened: true }`。这只表示扩展界面已经打开，不表示密钥已经更新。

未连接本站时返回 `未授权:请先调用 bts_requestAccounts`。钱包锁定时返回 `钱包已锁定`。
