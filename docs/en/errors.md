---
title: Errors
nav: Errors
order: 7
description: The CubWallet provider has no numeric error codes. Failures reject with Error.message only. This page lists the messages a page can see.
---

# Errors

When `window.bitshares.request` fails, it rejects a standard `Error`. The only value the page receives is `error.message` (a string). There is **no** EIP-1193-style numeric `code` and no `data` field.

Only that string is copied across the content-script boundary, so match on the **full message** (some messages interpolate an account id, a public key or a method name). The tables below list the messages the current source can return to a dApp.

## Entry point

| Message | When |
| --- | --- |
| `method required` | `request` was called without a string `method` |
| `扩展连接失败` | The content script could not reach the extension background (disabled or reloading) |
| `不支持的方法: <method>` | The method name is not one of the implemented methods |

## Approval window

| Message | When |
| --- | --- |
| `该站点已有待处理的请求` | This origin already has a connect or sign request in flight |
| `待处理请求过多` | The wallet already has 5 pending approvals |
| `请求超时` | The approval window had no result after 5 minutes |
| `用户拒绝了请求` / `The user rejected the request` | The user clicked reject. Chinese when the wallet language is Chinese, English when it is English. Same sentence for connect, transaction sign, and message sign |
| `用户关闭了确认窗口` / `The user closed the confirmation window` | The user closed the approval window. Follows the wallet language, same as reject |
| `请求不存在或已过期。若钱包刚锁定或后台被回收,请在 dApp 中重新发起请求。` | The pending record is gone (for example the service worker was discarded) |

## Authorization and accounts

| Message | When |
| --- | --- |
| `未授权:请先调用 bts_requestAccounts` | A signing method was called before this origin was authorized |
| `账户 <id> 未授权给此站点` | An account that must sign or encrypt a memo is not authorized for this origin |
| `账户 <id> 在钱包中没有私钥` | The account is watch-only, or the wallet has no private key for it |
| `公钥 <pub> 不属于已授权给此站点的账户` | The operation names a public key that does not belong to an authorized account |
| `盲输入所需的密钥不属于已授权给此站点的账户(钱包不支持盲转账一次性密钥)` | A blinded input key does not belong to an authorized account |

## Message signing

`bts_signMessage` returns `error.message` in the **wallet language**. The table lists Chinese, then English. Reject and close use the shared sentences above. A locked wallet normally shows the unlock form in the same window and continues after a successful unlock. If the window is already showing one of these failures, closing it returns that failure (in the wallet language) instead of the generic close sentence.

| Message (中文 / English) | When |
| --- | --- |
| `params 必须是对象` / `params must be an object` | `params` is missing, or is not a plain object |
| `消息必须是字符串` / `message must be a string` | `message` is missing or is not a string |
| `消息不能为空` / `The message is empty` | `message` is an empty string, or hex that decodes to zero bytes |
| `encoding 只能是 utf8 或 hex` / `encoding must be utf8 or hex` | `encoding` is present and is not `utf8` or `hex` |
| `消息不是有效的十六进制` / `The message is not valid hex` | `encoding` is `hex` but `message` is not even-length hex (a `0x` prefix is rejected) |
| `消息过长(最多 8192 字节)` / `The message is too long (at most 8192 bytes)` | The encoded message is longer than 8192 bytes |
| `该内容以 chain_id 开头,看起来是一笔交易,消息签名已拒绝。请改用 bts_signTransaction` / `This content starts with a chain id and looks like a transaction. Message signing was refused. Use bts_signTransaction` | The bytes start with the mainnet or testnet chain id, so they are a transaction preimage |
| `account 必须是账户 id(1.2.x)` / `account must be an account id (1.2.x)` | `account` was sent and is not an account id |
| `未授权:请先调用 bts_requestAccounts` / `Not authorized: call bts_requestAccounts first` | This origin is not authorized yet |
| `账户 <id> 未授权给此站点` / `Account <id> is not authorized for this site` | `account` is not one of the accounts granted to this origin |
| `账户 <id> 是观察账户,没有私钥,不能签名消息` / `Account <id> is watch-only and has no private key, so it cannot sign a message` | The account is watch-only |
| `账户 <id> 在钱包中没有私钥` / `Account <id> has no private key in this wallet` | The account is not in this wallet |
| `本钱包没有账户 <name> 当前的备注(memo)私钥,无法签名消息` / `This wallet does not have the current memo private key for <name>, so it cannot sign the message` | The wallet does not hold the private key for the account's current on-chain memo public key |
| `链上没有该账户` / `This account does not exist on chain` | The node has no account with that id |
| `链上账户没有备注公钥,无法签名消息` / `This account has no memo public key on chain, so a message cannot be signed` | The account object has no memo public key |
| `链上备注公钥已变化,请重新发起签名` / `The on-chain memo public key changed. Start the signature request again` | The on-chain memo key changed after the confirm window was opened |
| `无法连接节点以核对备注公钥` / `Could not reach a node to check the memo key` | The wallet could not reach a node to read the memo key |
| `请先解锁` / `Unlock the wallet first` | The wallet was locked again at the moment of approval |

## Operation format

| Message | When |
| --- | --- |
| `operations 不能为空` | `operations` is missing or is not a non-empty array |
| `单笔交易/提案最多 50 个操作` | A level contains more than 50 operations |
| `提案嵌套过深` | `proposal_create` is nested more than 3 levels deep |
| `operation must be [type, data]` | An item is not a 2-element array, or the second element is not an object |
| `不支持的操作类型: <type>(未知操作一律拒绝)` | Unknown operation name or id |
| `<name> 是链上自动生成的虚拟操作,不能签名提交` | A virtual operation was submitted |
| `proposal_create.proposed_ops 不能为空` | A proposal was created with no inner operations |

Illegal field types, missing required fields, or values the serializer cannot encode also fail while the transaction is built. The message then comes from the serializer or from a node query. Use correct account / asset ids, integer amounts and timestamp strings.

## Memos

| Message | When |
| --- | --- |
| `<name> 不支持明文备注` | A plaintext memo was set on an operation that does not support it |
| `备注过长(最多 2048 字节)` | The plaintext memo is longer than 2048 bytes |
| `备注的发送方或接收方账户不存在` | The chain has no account for the memo sender or recipient |
| `本钱包没有账户 <name> 当前的备注(memo)私钥,无法加密备注` | The wallet does not hold the private key for the account's current memo public key |

## Pre-sign checks (chain id and expiration)

These run when the approval window is opened. If they fail, the window shows the error and the user cannot approve; if approval is still attempted, the same message is returned to the dApp.

| Message | When |
| --- | --- |
| `chain_id 不匹配:当前网络 <first 8 of expected>…, 节点/交易 <first 8 of actual>…` | The node's chain id does not match the wallet's current network |
| `交易已过期,已拒绝签名` | The transaction expiration is not after the head-block time or local now |
| `交易过期时间超过 BitShares 上限(1 天),已拒绝签名` | Expiration is more than 86400 seconds after the head block |
| `交易过期时间过长(超过 1 小时),已拒绝签名` | Expiration is more than 3600 seconds after the head block (stricter than the chain) |

Normally the wallet sets expiration to 10 minutes after the head block, so the last three should not appear. A node with the wrong chain id, or a very wrong local clock, can still trigger them.

## After the user approves (keys)

These appear when the user has already confirmed but the wallet cannot finish signing.

| Message | When |
| --- | --- |
| `此交易需要 owner 私钥。请在确认窗口重新输入钱包密码并明确同意。` | The owner key is required but the password was not re-entered |
| `请输入账户名以确认使用 owner 私钥` | The account name was not typed as required |
| `请输入钱包密码以使用 owner 私钥` | The wallet password was not entered |
| `请先解锁` | The wallet was locked at confirm time |
| `钱包中没有单独保护的 owner 私钥` | There is no owner-key vault |
| `本钱包没有账户 <id> 的 OWNER 私钥` | The owner private key for that account is missing |
| `本钱包没有账户 <id> 的 active 私钥` | The active private key for that account is missing |
| `本钱包没有公钥 <pub> 对应的私钥` | The named public key is not in the wallet |
| `dApp 不能在未明确同意的情况下使用 owner 私钥` | An owner key was required for a named key without the extra consent step |
| `此请求只允许使用活跃权限签名` / `This request may only be signed with the active authority` | `bts_signActiveTransaction` was given a transaction that needs owner authority from this wallet, an authorized account, or an account that will sign |
| `本钱包没有满足盲输入所需权限的密钥` | No key satisfies the blinded input authority |
| `没有可用于签名的密钥` | No signing key could be selected |
| `请选择至少一个账户` | No account was checked in the connect window |

Show `error.message` to the user. Do not assume a particular error “cannot happen”. Rejection, closing the window and timeout are normal outcomes, not application faults that should immediately re-open a popup.
