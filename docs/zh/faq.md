---
title: 常见问题
nav: 常见问题
order: 12
description: 检测不到钱包、账户为空、观察账户不能签名、备注和过期时间等常见问题。
---

# 常见问题

## 为什么检测不到 `window.bitshares`？

最常见的原因：用 `file://` 打开了页面、站点是普通 http（不是 localhost）、页面在 iframe 里，或未安装 / 未启用扩展。请用 `http://localhost` 或 https 在顶层窗口打开，并确认工具栏里 CubWallet 图标可用。同时监听 `bitshares#initialized`，避免在注入完成前就下结论。

## 为什么 `bts_accounts` 返回空数组？

可能是还没调用过 `bts_requestAccounts`、用户拒绝了连接、钱包当前是锁定状态，或用户切换到了另一个尚未授权的网络。锁定时即使曾经授权过，这个方法也会返回 `[]`。先看 [`bts_chainId`](api.html#bts_chainId)，再在解锁后重试。

## 连接成功了，为什么签名还是失败？

确认窗口里如果选的是观察账户，它可以出现在已授权列表中，但不能签名，错误为 `账户 <id> 在钱包中没有私钥`。请让用户改用带私钥的账户，或先把该账户的密钥导入钱包。

另外，操作里的 `from` / `seller` / `fee_paying_account` 等必须是**已授权给本站**的账户 id。写了未授权账户会得到 `账户 <id> 未授权给此站点`。

## 交易过期时间和挂单过期时间有什么区别？

交易的 `expiration` 由钱包设为头块后约 10 分钟，用来限制这张已签名交易的有效期，dApp 不能改。`limit_order_create` 里的 `expiration` 是挂单在市场上的有效期，由你在操作字段里提供。

## 能不能传账户名而不是账户 id？

不能。操作字段必须是 `1.2.x` 这种对象 id。测试页会另外连接公共节点，把你输入的账户名解析成 id，再交给钱包。你的 dApp 如果也要接受账户名，需要自己做解析，并先核对 chain id。

## 用户换了一个账户，页面怎么知道？

订阅 [`accountsChanged`](events.html#accountsChanged)。用户在钱包里切换到另一个已授权给本站的账户时，页面会收到新列表，第一项就是新的当前账户；不需要刷新页面。如果切换到的账户没有授权给本站，页面不会收到任何通知（和 MetaMask 一致）。需要展示账户时也可以再次调用 `bts_accounts`，切换网络或解锁同样会让列表变化。

## 如何断开连接？

把本页保存的账户状态清掉即可。钱包里的站点授权不会因此消失，用户可以在钱包设置中撤销某个站点的授权。目前没有供 dApp 调用的撤销方法。

## 消息签名用的是哪把密钥，怎么验证？

`bts_signMessage` 用的是账户当前的备注密钥，不是 active 或 owner。确认窗口会标出这个角色。返回值里有 `pubkey`、`signature` 和 `bytes`。用 `Signature.fromHex(signature).verifyBuffer(Buffer.from(bytes, 'hex'), publicKey)` 验证，并核对 `pubkey` 等于链上该账户的 `options.memo_key`。详见 [bts_signMessage](api.html#bts_signMessage)。观察账户，或钱包里没有当前备注私钥的账户，不能签名；错误信息会写明原因。

## 测试应该用哪个方法？

开发时优先用 `bts_signTransaction`（只签名，不广播），并在确认窗口点拒绝或仅签名。不要在未确认的情况下对主网调用 `bts_signAndBroadcast`。官方 [dApp 测试页](/test-dapp/) 把广播按钮单独标了出来，并且需要再点一次才会调用。
