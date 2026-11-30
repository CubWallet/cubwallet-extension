---
title: 事件
nav: 事件
order: 5
description: provider.on 可订阅的事件：lock、unlock、chainChanged，以及 DOM 公告事件 bitshares#initialized。
---

# 事件

用 `provider.on(event, fn)` 订阅，用 `provider.removeListener(event, fn)` 取消。回调里抛出的异常会被吞掉，不会中断其它监听器。

当前会向页面推送的 `provider` 事件只有下面三个。另有一个挂在 `window` 上的 DOM 公告事件，见 [检测钱包](detect.html)。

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

## `bitshares#initialized`

这不是 `provider.on` 的事件，而是 `window` 上的 DOM 事件，在 `window.bitshares` 安装完成时派发一次。用法见 [检测钱包](detect.html)。
