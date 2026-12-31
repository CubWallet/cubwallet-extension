<p align="center">
  <img src="brand/logo.png" width="128" height="128" alt="CubWallet">
</p>

# CubWallet · 小熊钱包

<p align="center"><strong>面向 BitShares 的开源浏览器扩展钱包。</strong></p>

<p align="center">
  <a href="https://github.com/CubWallet/cubwallet-extension/releases/latest"><img src="https://img.shields.io/github/v/release/CubWallet/cubwallet-extension" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/CubWallet/cubwallet-extension" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="https://cubwallet.github.io/">官网</a> ·
  <a href="https://cubwallet.github.io/trade/">CubWallet Trade</a> ·
  <a href="https://cubwallet.github.io/docs/">开发者文档</a> ·
  <a href="https://cubwallet.github.io/test-dapp/">dApp 测试页</a> ·
  <a href="README.en.md">English</a>
</p>

CubWallet（小熊钱包）在 Chrome 和 Firefox 里管理 BitShares 账户：创建或导入钱包、查看余额与历史、转账和兑换，并给网页 dApp 做连接与签名。私钥只在扩展内使用，网页看不到。交易网页 [CubWallet Trade](https://cubwallet.github.io/trade/) 同样不接触私钥，每笔交易都要在钱包里确认。

目前尚未经过第三方安全审计。建议先用小额资产或测试网。

## 安全性

以下说明均对照当前源码核对。

- **保险库加密：** 钱包密码经 PBKDF2-HMAC-SHA256（**600,000** 次迭代、32 字节随机盐）派生 256 位密钥，再用 **AES-256-GCM**（每次加密使用随机 12 字节 IV）加密。密码本身不会存储。解锁后，派生密钥和自动锁定的截止时间只放在 `chrome.storage.session` 里（仅存于内存、不写入磁盘，内容脚本读不到），这样浏览器回收后台进程也不会提前锁定；锁定、到达截止时间或关闭浏览器后即清除。
- **私钥不离开扩展：** 签名在扩展后台完成（Chrome 为 service worker，Firefox 为后台脚本），网页和 dApp 拿不到私钥。用户主动导出私钥时，必须再次输入钱包密码，密钥仅显示在扩展页面中。
- **owner 密钥隔离：** owner 私钥单独加密保存（独立的盐和 IV，同样是 PBKDF2 600,000 次 + AES-GCM）。普通解锁只解密日常使用的 active / memo 密钥。dApp 不能在未明确同意的情况下使用 owner；需要 owner 时会额外警告，并要求再次输入钱包密码，签名后立即从内存清除。
- **签名前检查：** 交易的 `chain_id` 必须与当前网络一致。过期时间必须在未来，且相对区块头时间不得超过 **1 小时**（比对链上常见的 1 天上限更严）。钱包自己构造的交易过期时间约为区块头时间加 10 分钟。
- **每笔 dApp 请求都要确认：** 连接授权、交易签名、签名并广播、消息签名都会弹出确认窗，并显示请求来源。没有静默签名。`bts_chainId` 和已授权账户查询不会弹窗。确认页先展示白话摘要，原始操作、过期时间和 `chain_id` 放在可展开的详情里。待签名字节会在扩展内反序列化后再展示，不以 dApp 传来的 JSON 为准。消息签名使用备注密钥，不是交易，也不会广播。
- **高风险操作：** 修改权限等操作会显示警告和权限变更对比，必须输入账户名才能确认；需要 owner 时还要再输入钱包密码。
- **自动锁定：** 默认距最后一次操作 15 分钟后锁定（可设为 1 / 5 / 15 / 30 / 60 / 240 分钟），在钱包里操作或网页发来请求都会重新计时；只是开着弹窗不算操作。系统锁屏时立即锁定。
- **运行环境：** Manifest V3；特权上下文使用 LavaMoat 与 SES lockdown。扩展页 CSP 为 `default-src 'none'`、`script-src 'self'`、`style-src 'self'`、`img-src 'self' data:`、`object-src 'none'`，不加载远程脚本，也不向 dApp 来源请求 favicon。
- **无遥测：** 扩展不会上报使用数据或分析事件。
- **注入范围：** 只在顶级框架的 `https` 页面，以及 `http://localhost` / `http://127.0.0.1` 注入 `window.bitshares`。观察账户可以连接，但不能签名。

发现漏洞请不要公开发 issue，按 [SECURITY.md](SECURITY.md) 通过 GitHub 私下报告。

## 支持范围

| 项目 | 说明 |
| --- | --- |
| 浏览器 | 桌面版 **Chrome 116+**（自动化测试在 Chromium 中进行），以及桌面版 **Firefox 128+**（使用单独的 Firefox 安装包，自动化测试在 Firefox 中进行）。尚未在 Edge 或 Brave 上做专门验证；不支持手机或平板。 |
| 网络 | BitShares **主网**和**测试网**，可切换；连接节点前会校验 `chain_id`。 |
| 钱包功能 | 创建 / 导入钱包（账户名 + 密码、WIF）、观察账户、转账（含加密备注）、流动池兑换、限价挂单、终身会员、提案与多签、账户权限、兑换资产白名单、交易历史（Elasticsearch，失败时回退节点）、收款二维码。钱包内还可进行流动池注资 / 撤资、智能币、投票、见证人创建与更新等。 |
| 交易网页 | [CubWallet Trade](https://cubwallet.github.io/trade/)：行情、兑换、挂单；签名仍在扩展中完成。 |
| dApp | 注入 `window.bitshares`，方法为 `bts_chainId`、`bts_accounts`、`bts_requestAccounts`、`bts_signTransaction`、`bts_signActiveTransaction`、`bts_signAndBroadcast`、`bts_signMessage`（用备注密钥签消息，不是交易）。`bts_signActiveTransaction` 只签名、不广播，并且只用活跃权限。仅当本钱包、已授权账户或本次签名账户需要 owner 权限时拒绝；其他账户的 owner 操作由那些账户自行签名。文档：[cubwallet.github.io/docs](https://cubwallet.github.io/docs/)；测试页：[cubwallet.github.io/test-dapp](https://cubwallet.github.io/test-dapp/)。 |

**尚未支持：** 硬件钱包（Ledger、Trezor 等）、移动端（含 Firefox 安卓版）、Beet 兼容层，以及钓鱼网站拦截名单。

## 安装

### Chrome

1. 从 [Releases](https://github.com/CubWallet/cubwallet-extension/releases/latest) 下载 `cubwallet-chrome-<版本号>.zip`（例如 `cubwallet-chrome-0.105.0.zip`）并解压（根目录应为 `manifest.json`）。可用同页的 `SHA256SUMS` 核对安装包：把 zip 与 `SHA256SUMS` 放在同一目录后运行 `sha256sum -c SHA256SUMS`。
2. 打开 Chrome 的 `chrome://extensions`，打开右上角「开发者模式」。
3. 点击「加载已解压的扩展程序」，选中解压后的目录。
4. 首次安装会自动打开创建 / 导入钱包页面。

扩展 ID 由 manifest 中的公钥固定为 `fcbagonpcgehhmhfflokjjfkdehclfpi`，换目录加载也不会变。已安装用户升级后，账户和设置会保留。

### Firefox

Firefox 使用单独的安装包 `cubwallet-firefox-<版本号>.zip`（例如 `cubwallet-firefox-0.105.0.zip`；需要桌面版 Firefox 128 或更高版本），钱包功能与 Chrome 版相同。这个安装包还没有经过 Mozilla 签名，也没有上架 Firefox 扩展商店（AMO），所以普通版 Firefox 只能「临时加载」：

1. 从 [Releases](https://github.com/CubWallet/cubwallet-extension/releases/latest) 下载 `cubwallet-firefox-<版本号>.zip`，不用解压。同样可用 `SHA256SUMS` 核对。
2. 在 Firefox 地址栏打开 `about:debugging#/runtime/this-firefox`。
3. 点击「临时载入附加组件…」（Load Temporary Add-on…），选中下载的 `cubwallet-firefox-<版本号>.zip`。
4. 首次安装会自动打开创建 / 导入钱包页面。可在工具栏的扩展菜单里把小熊钱包固定到工具栏。

**注意：** 临时加载的扩展在 Firefox 重启后会被移除，**默认连同钱包数据一起删除**。每次重启后需要按上面的步骤重新载入。想在重新载入后保留钱包，请先在 `about:config` 里把下面两项设为 `true`，再载入扩展：

- `extensions.webextensions.keepStorageOnUninstall`
- `extensions.webextensions.keepUuidOnUninstall`

无论如何，请先备份好备份短语或私钥。

**长期安装：** Firefox 开发者版（Developer Edition）、Nightly 或 ESR 可以永久安装未签名扩展：在 `about:config` 中把 `xpinstall.signatures.required` 设为 `false`，然后在 `about:addons` 右上角齿轮菜单选「从文件安装附加组件…」，选中 `cubwallet-firefox-<版本号>.zip`。普通版 Firefox 不允许这样安装。

Firefox 版的附加组件 ID 为 `cubwallet@cubwallet.github.io`。Firefox 和 Chrome 的钱包数据互不相通，在 Firefox 中需要重新创建或导入账户。

## Android App

仓库内提供可安装的安卓版（`apps/android`）。它复用扩展的钱包核心与界面，并内置 DApp 浏览器。构建需要 Node.js 22、JDK 21 和 Android SDK 36：

```bash
npm ci
npm run android:apk
```

Debug APK 位于 `apps/android/android/app/build/outputs/apk/debug/app-debug.apk`。说明见 [apps/android/README.md](apps/android/README.md)。

## 从源码构建

需要 [Node.js 22](https://nodejs.org/)，以及 Chrome 116+ 或 Firefox 128+。

```bash
npm ci
npm run build      # 类型检查 + 生产构建（LavaMoat + SES）→ dist/
npm run package    # 打包为 release/cubwallet-chrome-<版本号>.zip（Chrome）、release/cubwallet-firefox-<版本号>.zip（Firefox），并写入 release/SHA256SUMS
```

然后在 `chrome://extensions` 中加载 `dist/` 目录。Firefox 版由同一份构建生成：`npm run build:firefox` 输出到 `dist-firefox/`，在 `about:debugging` 中选中其中的 `manifest.json` 即可临时加载。Firefox 版只在 manifest 上与 Chrome 版不同（后台脚本、附加组件 ID、最低 Firefox 版本），见 `scripts/firefox-manifest.mjs`。常用检查：`npm test`、`npm run typecheck`。

## 参与贡献

申请把资产加入兑换白名单，请见 [CONTRIBUTING.md](CONTRIBUTING.md)。代码改动请先跑通 `npm test` 和 `npm run typecheck`，再提交 pull request。

## 许可

[MIT](LICENSE)

版本记录见 [CHANGELOG.md](CHANGELOG.md)。
