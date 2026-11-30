---
title: 主网与测试网
nav: 主网与测试网
order: 9
description: CubWallet 支持的两个网络、chain id、地址前缀，以及 dApp 如何感知用户切网。
---

# 主网与测试网

CubWallet 目前内置两个网络。当前网络由**用户在钱包里选择**，dApp 只能读取，不能切换。

{{NETWORKS_TABLE}}

公钥 / 地址的前缀随网络变化：主网以 `BTS` 开头，测试网以 `TEST` 开头。账户 id 的写法相同（都是 `1.2.x`），但两边的账户互不相通。请先用 [`bts_chainId`](api.html#bts_chainId) 确认网络，再使用该网络上的账户和资产 id。

核心资产都是 `1.3.0`：主网上是 BTS，测试网上是 TEST，精度都是 5。

## 切网之后

用户切换网络时，页面会收到 [`chainChanged`](events.html#chainChanged)，payload 为新的 `{ chainId, network }`。此时应当：

1. 更新页面上的网络指示；
2. 重新调用 `bts_accounts`（授权按网络分开存储，账户列表通常会变）；
3. 丢掉上一个网络的资产缓存、挂单列表等。

如果新网络下本站还没有授权，`bts_accounts` 会返回 `[]`，需要再次调用 `bts_requestAccounts`。

## 节点

钱包使用用户在设置里选择的节点（有内置默认列表）。dApp 测试页为了把账户名、资产符号解析成 id，会**另外**连接公共只读节点，并核对该节点的 `get_chain_id`。这些查询只用于填表，真正签名时以钱包连接的节点和确认窗口为准。

不要假设你在页面里连的节点与钱包是同一个。构造操作时尽量使用账户 id 和资产 id；若你自己做名称解析，务必先核对 chain id。
