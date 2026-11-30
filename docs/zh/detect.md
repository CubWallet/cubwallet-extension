---
title: 检测钱包
nav: 检测钱包
order: 3
description: 如何检测 window.bitshares、识别 CubWallet，以及 bitshares#initialized 事件的时机。
---

# 检测钱包

## `window.bitshares`

扩展在页面的 MAIN world 注入一个被 `Object.freeze` 的对象，并把它定义在 `window.bitshares` 上（不可写、不可配置、可枚举）。如果页面里已经有同名对象，扩展不会覆盖。

对象上的字段和方法只有这些：

| 成员 | 类型 | 说明 |
| --- | --- | --- |
| `isCubWallet` | `true` | 用来确认提供者是 CubWallet |
| `isBtsWallet` | `true` | 兼容旧名（BTS Wallet 0.16 及更早）。新代码请优先检查 `isCubWallet` |
| `request({ method, params })` | `Promise` | 调用 RPC 方法 |
| `on(event, fn)` | `void` | 订阅事件 |
| `removeListener(event, fn)` | `void` | 取消订阅 |

没有 `selectedAddress`、`chainId` 这类同步属性，也没有 `enable()`。网络和账户都要通过 `request` 查询。

## 公告事件 `bitshares#initialized`

注入完成后，扩展会在 `window` 上派发一个普通的 DOM 事件：

```js
window.dispatchEvent(new Event('bitshares#initialized'));
```

这不是 `provider.on(...)` 的事件，要用 `window.addEventListener('bitshares#initialized', ...)` 监听。如果脚本执行时提供者已经在，这个事件不会再发一次，所以要同时做两件事：

```js
function whenBitsharesReady(cb) {
  if (window.bitshares) {
    cb(window.bitshares);
    return;
  }
  window.addEventListener('bitshares#initialized', () => {
    if (window.bitshares) cb(window.bitshares);
  }, { once: true });
}
```

## 何时会注入

后台只接受满足以下全部条件的连接，页面也只有在这些条件下才用得到提供者：

1. 页面源是 `https://主机`（不能带路径；标准 https 源），或 `http://localhost[:端口]`，或 `http://127.0.0.1[:端口]`。
2. 是**顶层**frame（`frameId === 0`）。内嵌 iframe 里没有提供者。
3. 连接来自本扩展的内容脚本（由浏览器填写 `port.sender`，页面无法伪造）。

因此：

- 用 `file://` 打开本地 HTML 会失败。请在本机起一个静态服务，例如 `python3 -m http.server 8080`，然后打开 `http://localhost:8080/`。
- `http://` 的公网或局域网地址（除 localhost / 127.0.0.1 外）不会注入。
- 扩展未启用、被站点禁用，或用户尚未安装时，`window.bitshares` 为 `undefined`。

站点来源（origin）以浏览器提供的 `port.sender.origin` 为准，页面自己声明的域名无效。授权和确认窗口里显示的也是这个 origin。

## 识别 CubWallet

```js
const bts = window.bitshares;
if (bts?.isCubWallet) {
  // CubWallet（小熊钱包）
} else if (bts?.isBtsWallet) {
  // 旧版本曾用这个标记；CubWallet 仍然设置为 true，便于已有 dApp 继续工作
}
```

`isBtsWallet` 会长期保留，不作为“不是 CubWallet”的依据。
