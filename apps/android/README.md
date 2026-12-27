# CubWallet Android

小熊钱包安卓版。用 Capacitor 把现有钱包核心（`src/lib`、`src/background`）和 React 界面（`src/ui`）装进 App，不另写一套加密或交易逻辑。

## 结构

- `src/chrome-polyfill.ts`：用 IndexedDB / 内存模拟 `chrome.storage`、`chrome.runtime`、`chrome.tabs`、`chrome.windows`、`chrome.alarms`
- `src/dapp-*.ts`：内置浏览器地址校验、`window.cubwallet` / `window.bitshares` 注入、与后台端口桥接
- `android/`：Capacitor 安卓工程，含内置 WebView 插件 `DappBrowser`
- 钱包界面仍走 `home.html` 同款全页布局，并适配状态栏与底部安全区

会话密钥只放内存，对应扩展里的 `chrome.storage.session`。保险库密文写入本机 IndexedDB。

## 本地

需要 Node.js 22、JDK 21、Android SDK 35。

```bash
npm ci
npm run android:build     # 类型检查并构建 Web 资源到 apps/android/dist
npm run android:sync      # 同步到 Capacitor 安卓工程
npm run android:apk       # 产出 Debug APK
```

Debug APK 路径：`apps/android/android/app/build/outputs/apk/debug/app-debug.apk`

浏览器预览（无内置 WebView 注入）：

```bash
npm run android:dev       # http://127.0.0.1:5300
```

## 内置浏览器

可输入 https 地址，并提供常用入口：

- https://bitshares-tool.deed.page/
- https://p2p.bitface.date/
- https://bitsharescan.deed.page/

页面会注入与扩展兼容的 Provider。连接、签名等请求会拉起钱包确认界面，用户同意后结果回传网页。

## 注意

当前产物是 Debug 签名，便于安装测试。正式发布需要独立的 release keystore，且不要把正式密钥提交进仓库。
