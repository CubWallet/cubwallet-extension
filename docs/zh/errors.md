---
title: 错误
nav: 错误
order: 7
description: CubWallet 提供者没有数字错误码，失败时只返回 Error.message。本页列出页面会看到的全部文案。
---

# 错误

`window.bitshares.request` 在失败时 reject 一个标准 `Error`。页面能读到的只有 `error.message`（字符串）。**没有** EIP-1193 那样的数字 `code`，也没有 `data` 字段。

消息在内容脚本和页面之间传递时只保留这句字符串，因此请按**完整文案**判断（部分消息会插入账户 id、公钥或方法名）。下面按出现场景列出当前源码里会返回给 dApp 的消息。

## 调用入口

| 消息 | 何时出现 |
| --- | --- |
| `method required` | `request` 的参数没有字符串类型的 `method` |
| `扩展连接失败` | 内容脚本连不上扩展后台（扩展被禁用或刷新） |
| `不支持的方法: <method>` | 方法名不是已实现的方法之一 |

## 确认窗口

| 消息 | 何时出现 |
| --- | --- |
| `该站点已有待处理的请求` | 同一 origin 已有一个未结束的连接或签名请求 |
| `待处理请求过多` | 全钱包未处理请求已有 5 个 |
| `请求超时` | 确认窗口打开后 5 分钟内没有结果 |
| `用户拒绝了请求` / `The user rejected the request` | 用户点了拒绝。钱包语言是中文时用中文，是 English 时用英文。连接、交易签名和消息签名用同一句 |
| `用户关闭了确认窗口` / `The user closed the confirmation window` | 用户关掉了确认窗口。语言规则与拒绝相同 |
| `请求不存在或已过期。若钱包刚锁定或后台被回收,请在 dApp 中重新发起请求。` | 待确认记录已不在内存中（例如 service worker 被回收） |

## 授权与账户

| 消息 | 何时出现 |
| --- | --- |
| `未授权:请先调用 bts_requestAccounts` | 尚未对本站授权就调用了签名方法 |
| `账户 <id> 未授权给此站点` | 操作里需要签名或加密备注的账户不在本站授权列表中 |
| `账户 <id> 在钱包中没有私钥` | 该账户是观察账户，或钱包里没有它的私钥 |
| `公钥 <pub> 不属于已授权给此站点的账户` | 操作指定了不属于已授权账户的公钥 |
| `盲输入所需的密钥不属于已授权给此站点的账户(钱包不支持盲转账一次性密钥)` | 隐私转账的盲输入密钥对不上已授权账户 |

## 消息签名

`bts_signMessage` 的 `error.message` 跟随**钱包语言**。下表先写中文，再写英文。拒绝和关闭窗口用上面的共用句子。钱包如果锁着，同一个窗口会先要求解锁，解锁成功后再继续。如果窗口已经在显示下面的某个失败，关闭窗口会返回那个失败（按钱包语言），而不是通用的关闭句子。

| 消息（中文 / English） | 何时出现 |
| --- | --- |
| `params 必须是对象` / `params must be an object` | 没有 `params`，或 `params` 不是普通对象 |
| `消息必须是字符串` / `message must be a string` | 缺少 `message`，或它不是字符串 |
| `消息不能为空` / `The message is empty` | `message` 是空字符串，或十六进制解码后没有字节 |
| `encoding 只能是 utf8 或 hex` / `encoding must be utf8 or hex` | 传了 `encoding`，但不是 `utf8` 或 `hex` |
| `消息不是有效的十六进制` / `The message is not valid hex` | `encoding` 为 `hex`，但 `message` 不是偶数长度的十六进制（带 `0x` 前缀也会被拒绝） |
| `消息过长(最多 8192 字节)` / `The message is too long (at most 8192 bytes)` | 编码后的消息超过 8192 字节 |
| `该内容以 chain_id 开头,看起来是一笔交易,消息签名已拒绝。请改用 bts_signTransaction` / `This content starts with a chain id and looks like a transaction. Message signing was refused. Use bts_signTransaction` | 字节以主网或测试网 chain id 开头，属于交易签名原文 |
| `account 必须是账户 id(1.2.x)` / `account must be an account id (1.2.x)` | 传了 `account`，但不是账户 id |
| `未授权:请先调用 bts_requestAccounts` / `Not authorized: call bts_requestAccounts first` | 尚未对本站授权 |
| `账户 <id> 未授权给此站点` / `Account <id> is not authorized for this site` | `account` 不在本站已授权账户里 |
| `账户 <id> 是观察账户,没有私钥,不能签名消息` / `Account <id> is watch-only and has no private key, so it cannot sign a message` | 该账户是观察账户 |
| `账户 <id> 在钱包中没有私钥` / `Account <id> has no private key in this wallet` | 钱包里没有这个账户 |
| `本钱包没有账户 <name> 当前的备注(memo)私钥,无法签名消息` / `This wallet does not have the current memo private key for <name>, so it cannot sign the message` | 钱包没有该账户当前链上备注公钥对应的私钥 |
| `链上没有该账户` / `This account does not exist on chain` | 节点上没有这个账户 id |
| `链上账户没有备注公钥,无法签名消息` / `This account has no memo public key on chain, so a message cannot be signed` | 账户对象上没有备注公钥 |
| `链上备注公钥已变化,请重新发起签名` / `The on-chain memo public key changed. Start the signature request again` | 确认窗口打开之后，链上备注公钥变了 |
| `无法连接节点以核对备注公钥` / `Could not reach a node to check the memo key` | 钱包连不上节点，读不到备注公钥 |
| `请先解锁` / `Unlock the wallet first` | 最终确认时钱包又锁上了 |

## 操作格式

| 消息 | 何时出现 |
| --- | --- |
| `operations 不能为空` | 未传 `operations`，或不是非空数组 |
| `单笔交易/提案最多 50 个操作` | 某一层的操作数量超过 50 |
| `提案嵌套过深` | `proposal_create` 嵌套超过 3 层 |
| `operation must be [type, data]` | 某个元素不是长度为 2 的数组，或第二项不是对象 |
| `不支持的操作类型: <类型>(未知操作一律拒绝)` | 未知的操作名或编号 |
| `<name> 是链上自动生成的虚拟操作,不能签名提交` | 提交了虚拟操作 |
| `proposal_create.proposed_ops 不能为空` | 创建提案时没有内部操作 |

字段类型不合法、缺必填字段，或序列化器无法编码时，也会在构造交易阶段失败，消息来自序列化或节点查询。请保证账户 / 资产 id、整数金额、时间字符串等格式正确。

## 备注

| 消息 | 何时出现 |
| --- | --- |
| `<name> 不支持明文备注` | 在未列出的操作上放了明文字符串 memo |
| `备注过长(最多 2048 字节)` | 明文备注超过 2048 字节 |
| `备注的发送方或接收方账户不存在` | 加密备注时链上找不到对应账户 |
| `本钱包没有账户 <name> 当前的备注(memo)私钥,无法加密备注` | 钱包没有该账户当前 memo 公钥对应的私钥 |

## 签名前检查（chain id 与过期时间）

这些检查在打开确认窗口时就会做。若失败，确认窗口会显示错误，并且用户无法确认；若仍尝试确认，同样的消息会返回给 dApp。

| 消息 | 何时出现 |
| --- | --- |
| `chain_id 不匹配:当前网络 <当前前 8 位>…, 节点/交易 <实际前 8 位>…` | 节点返回的 chain id 与钱包当前网络不一致 |
| `交易已过期,已拒绝签名` | 交易过期时间不晚于头块时间或本地当前时间 |
| `交易过期时间超过 BitShares 上限(1 天),已拒绝签名` | 过期时间距头块超过 86400 秒 |
| `交易过期时间过长(超过 1 小时),已拒绝签名` | 过期时间距头块超过 3600 秒（钱包比链上更严） |

正常情况下交易过期时间由钱包设为头块后 10 分钟，不会触发后三条。若节点 chain id 异常或本机时钟严重不准，则可能看到这些错误。

## 用户确认之后（密钥）

以下消息出现在用户已经点了确认，但钱包无法完成签名时。

| 消息 | 何时出现 |
| --- | --- |
| `此交易需要 owner 私钥。请在确认窗口重新输入钱包密码并明确同意。` | 需要 owner 密钥但确认时未再输入密码 |
| `请输入账户名以确认使用 owner 私钥` | 未按要求输入账户名 |
| `请输入钱包密码以使用 owner 私钥` | 未输入密码 |
| `请先解锁` | 确认时钱包已锁定 |
| `钱包中没有单独保护的 owner 私钥` | 没有 owner 密钥保险库 |
| `本钱包没有账户 <id> 的 OWNER 私钥` | 缺少该账户的 owner 私钥 |
| `本钱包没有账户 <id> 的 active 私钥` | 缺少该账户的 active 私钥 |
| `本钱包没有公钥 <pub> 对应的私钥` | 操作指定的公钥不在钱包中 |
| `dApp 不能在未明确同意的情况下使用 owner 私钥` | 试图在未再授权的情况下用 owner 密钥满足指定公钥 |
| `此请求只允许使用活跃权限签名` / `This request may only be signed with the active authority` | `bts_signActiveTransaction` 遇到本钱包、已授权账户或本次签名账户需要 owner 权限 |
| `本钱包没有满足盲输入所需权限的密钥` | 盲输入权限无法满足 |
| `没有可用于签名的密钥` | 选不到任何签名密钥 |
| `请选择至少一个账户` | 连接确认时没有勾选账户 |

处理建议：把 `error.message` 展示给用户，不要假设某一种错误“不会发生”。用户拒绝、关闭窗口和超时是正常流程，不应当成程序故障反复弹窗。
