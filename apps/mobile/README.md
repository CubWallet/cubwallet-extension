# CubWallet 安卓版

面向手机的 CubWallet。界面与交互参考 MetaMask Mobile：底部导航、账户胶囊、收款/审批 Bottom Sheet、多标签 DApp 浏览器。钱包核心复用仓库 `src/lib` 的加密、密钥派生、保险库、交易序列化与 BitShares RPC。

## 架构

- `src/core`：Engine 与控制器（Keyring / 账户 / 网络 / 交易 / 权限 / 审批 / 浏览器）
- `src/ui`：移动端界面
- `src/platform`：EncryptedSharedPreferences、生物识别、原生 DApp WebView
- `android`：Capacitor Android 工程与原生插件

会话密钥只保存在内存中，锁定后清除。保险库密文写入 Android EncryptedSharedPreferences。

## 构建 Debug APK

```bash
npm ci
npm ci --prefix apps/mobile
npm run android:apk
```

产物：`apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`
