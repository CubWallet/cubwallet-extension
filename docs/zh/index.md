---
title: 介绍
nav: 介绍
order: 1
description: CubWallet（小熊钱包）向网页注入 window.bitshares，让 dApp 在用户确认后读取账户并签名 BitShares 交易。
---

# CubWallet 开发者文档

CubWallet（小熊钱包）是一款 BitShares 的 Chrome 扩展钱包。它向网页注入只读的 `window.bitshares` 对象，dApp 通过这个对象请求账户授权、查询当前网络，并在用户确认后签名或广播交易。

本文档描述**扩展里实际实现的接口**，以源码为准。没有实现的方法或事件不会写在这里。接口与 CubWallet 0.17 及本分支保持一致。

## 能做什么

- 检测钱包是否已注入，并区分 CubWallet 与旧名兼容标记。
- 读取当前网络的 `chainId`。
- 请求用户把本站账户授权给你的页面。
- 提交 1 到 10 个 BitShares 操作，由钱包补全手续费、引用区块和交易过期时间，弹出确认窗口后签名；可以选择只签名或签名并广播。
- 请用户用账户的备注密钥对一条消息签名。这条签名不是交易，也不会广播。
- 监听钱包锁定、解锁和切换网络。

## 不能做什么

网页**不能**读取私钥、助记词或 owner 密钥，也不能在没有用户点击确认的情况下签名。owner 私钥单独加密存放，普通解锁不会解密；只有用户在确认窗口再次输入钱包密码并核对账户名后，钱包才会用它签名。

钱包只在 **https** 站点，以及 **http://localhost** / **http://127.0.0.1** 的**顶层页面**注入提供者。用 `file://` 打开，或把页面放在 iframe 里，都检测不到钱包。

## 接下来

1. [快速开始](quickstart.html)：复制一段可运行的连接与签名代码。
2. [检测钱包](detect.html)：`window.bitshares`、`isCubWallet` 和 `bitshares#initialized`。
3. [API 参考](api.html)：每一个 RPC 方法的参数、返回值和错误。
4. 在 [dApp 测试页](/test-dapp/) 上对每个方法和常见操作点一次看看实际行为。

TypeScript 类型声明：[bitshares-provider.d.ts](bitshares-provider.d.ts)。
