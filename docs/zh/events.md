---
title: 事件
nav: 事件
order: 5
description: provider.on 可订阅的事件：lock、unlock、chainChanged、accountsChanged，以及 DOM 公告事件 bitshares#initialized。
---

# 事件

用 `provider.on(event, fn)` 订阅，用 `provider.removeListener(event, fn)` 取消。回调里抛出的异常会被吞掉，不会中断其它监听器。

当前会向页面推送的 `provider` 事件只有下面四个。另有一个挂在 `window` 上的 DOM 公告事件，见 [检测钱包](detect.html)。

## `lock` {#lock}

钱包被锁定时触发（用户锁定，或到达自动锁定时间）。**没有 payload**。

锁定之后：

- `bts_accounts` 返回 `[]`；
- 若本站在当前网络已有授权，调用 `bts_requestAccounts` 会再次打开确认窗口（因为“已授权且已解锁”这一条不再成立）。

```js
bts.on('lock', () => {
  renderDisconnected();
});
```

## `unlock` {#unlock}

钱包解锁成功时触发。**没有 payload**。适合在回调里重新调用 `bts_accounts`，恢复已授权账户。

```js
bts.on('unlock', async () => {
  const accounts = await bts.request({ method: 'bts_accounts' });
});
```

## `chainChanged` {#chainChanged}

用户在钱包里切换了网络时触发。payload 为：

```json
{
  "chainId": "39f5e2ede1f8bc1a3a54a7914414e3779e33193f1f5693510e73cb7a87617447",
  "network": "testnet"
}
```

字段含义与 [`bts_chainId`](api.html#bts_chainId) 的返回值相同。dApp **不能**请求切换网络；收到事件后应更新页面上的网络状态，并重新调用 `bts_accounts`（授权按网络分开存储，账户列表往往会变）。

```js
bts.on('chainChanged', async (data) => {
  console.log(data.network, data.chainId);
  const accounts = await bts.request({ method: 'bts_accounts' });
});
```

## `accountsChanged` {#accountsChanged}

本站能看到的账户列表发生变化时触发。典型情况：

- 用户在钱包里**切换了当前账户**，而新账户也已授权给本站：新账户排到列表第一位；
- 用户在钱包里把当前账户连接到本站，或从本站断开（列表为空时 payload 是 `[]`）；
- 用户从钱包里移除了账户，或切换了网络（授权按网络分开存储）。

payload 与 [`bts_accounts`](api.html#bts_accounts) 的返回值相同：`{ id, name }[]`，**第一项就是钱包当前账户**（前提是它已授权给本站）。

```js
bts.on('accountsChanged', (accounts) => {
  const current = accounts[0]; // 未授权时为 undefined
  render(current);
});
```

规则和 MetaMask 一致：

- 如果用户切换到一个**没有授权给本站**的账户，本站什么都不会收到，列表和顺序保持不变，页面也不会知道这个账户的存在。钱包里会显示“未连接”，用户可以在钱包里把它连接到本站。
- 只有本站已被授权的账户才会出现在 payload 里。
- 只有页面看到的列表确实变了才会触发，重复的通知会被丢弃。
- 页面加载或刷新后，`bts_accounts` 和 `bts_requestAccounts` 返回的顺序也是“当前账户在前”。

这是新增事件，不订阅它的旧页面不受影响，原有的 `lock`、`unlock`、`chainChanged` 行为不变。

## `bitshares#initialized`

这不是 `provider.on` 的事件，而是 `window` 上的 DOM 事件，在 `window.bitshares` 安装完成时派发一次。用法见 [检测钱包](detect.html)。
