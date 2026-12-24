# CubWallet(小熊钱包) dApp 测试页

一个零构建的静态页面(`index.html` + `app.js` + `forms.js` + `style.css`,以及自动生成的 `op-forms.js`、`op-templates.js`),用来在桌面版 Chrome 中测试 CubWallet(小熊钱包) 扩展的 `window.bitshares` 提供者。

配套说明见独立的[开发者文档](https://cubwallet.github.io/docs/)(中 / 英)。TypeScript 类型声明:[../../docs/typings/bitshares-provider.d.ts](../../docs/typings/bitshares-provider.d.ts)。

## 运行

**在线版**(GitHub Pages,https,可以直接用):https://cubwallet.github.io/test-dapp/

本地运行:

钱包只会向 **https** 或 **http://localhost / http://127.0.0.1** 的顶层页面注入 `window.bitshares`,**直接双击用 `file://` 打开是不行的**。在本目录下任选一种方式起一个本地服务:

```bash
cd examples/dapp-test
python3 -m http.server 8080      # 然后打开 http://localhost:8080/
# 或
npx serve -l 8080 .              # 然后打开 http://localhost:8080/
```

前提:桌面版 Chrome 已经加载了扩展(`dist/` 或解压后的 `release/cubwallet-chrome-<版本号>.zip`),钱包已创建,并且添加了一个**带私钥**的账户(观察账户不能签名)。

## 功能

| 区块 | 说明 |
|---|---|
| 钱包状态 | 检测 `window.bitshares`;页头网络指示;`bts_chainId` 显示网络和 chainId;`bts_requestAccounts` 连接(弹出钱包连接确认);`bts_accounts` 查看已授权账户;“本页断开”只清页面缓存,不撤销钱包授权;选择签名账户。每项都链到[开发者文档](https://cubwallet.github.io/docs/)的对应章节 |
| 方法 / 事件 | 每个已实现的 RPC 方法一栏;事件区单独记录 `lock` / `unlock` / `chainChanged` / `accountsChanged` / `bitshares#initialized`。`bts_signMessage` 用当前签名账户的备注密钥对一条文本或十六进制消息签名(不是交易,不广播),结果 JSON 显示在按钮下方 |
| 上次请求 / 响应 | 右侧固定展示最近一次 `request` 的 JSON 和错误信息,完整日志仍在下方 |
| 转账 / 挂单 / 撤单 | 快捷表单,各有「仅签名(不广播)」和「签名并广播」两个按钮,都会打开钱包审批窗口。收款方可填账户名或 `1.2.x`;资产可填符号或 `1.3.x`;按资产精度把人类可读金额换算成整数;转账可填**明文备注**,由钱包加密。挂单可设有效期(天)和 fill_or_kill;撤单可填 `1.7.x`,或点“加载我的挂单”后点选 |
| 全部操作表单 | **每种操作一个独立表单**,按 BitShares 操作编号排列在左侧,点开才渲染。字段用中文名(附原字段名);账户填账户名或 `1.2.x`(留空 = 当前签名账户);资产填符号或 `1.3.x`,金额按精度自动换算;时间用日期时间选择器(按本地时区填写,提交为 UTC);可选字段有“填写”勾选框;authority、price、资产参数等嵌套结构是子表单;特别复杂的用预填的 JSON 子字段。提案表单可以“添加内部操作”。每个表单都有“仅签名(不广播)”“签名并广播”“预览 JSON”按钮。7 种虚拟操作只显示不能提交的说明。表单由 `npm run gen:forms` 从钱包序列化器类型生成 |
| 高级:原始 JSON | 下拉框列出全部 **78 种**操作(标出风险基线和虚拟操作),选中后填入可编辑的示例 JSON;`$ACCOUNT` 自动替换为签名账户,不用填 fee。可以填单个操作数据,也可以填 `[["op名", {...}], ...]` 数组。同样有仅签名和签名并广播。模板由 `npm run gen:templates` 生成 |
| 流动池兑换 / 创建提案 | 快捷表单:`liquidity_pool_exchange`(池 id、买卖资产)和用一笔内部转账组成的 `proposal_create`。同样有仅签名和会广播两个按钮 |
| 日志 | 固定在右侧。每次请求的参数和结果/错误;`lock` / `unlock` / `chainChanged` / `accountsChanged` 事件 |

所有“签名并广播”按钮都标成了**会广播**,必须由你再点一次,页面不会自动广播。

页面**只构造 operations**,不填手续费、引用区块和过期时间,这些都由钱包补全,并在钱包审批窗口中确认。拒绝或关闭审批窗口时,页面会收到错误(`用户拒绝了请求` / `用户关闭了确认窗口`)。

### 名称和资产解析
页面会**另外直连一个公共节点(只读)**,用来把账户名转成 ID、查资产 ID 和精度、查询挂单。主网优先使用 `wss://api.bitshares.dev`(连接后会核对 `get_chain_id`)。这一步只用于填表;**最终以钱包审批窗口中从交易字节解码出的内容为准**。

### 备注(memo)
从 0.2.0 起,dApp 可以直接传**明文**:`memo: '你好'`(或 `{ plaintext: '你好' }`)。钱包在 service worker 里用发送方当前链上 memo_key 对应的私钥加密,确认页显示解密后的明文。支持 `transfer`、`override_transfer`、`asset_issue`、`withdraw_permission_claim` 的 `memo` 和 `htlc_create` 的 `extensions.memo`(也包括提案里的嵌套操作)。钱包里没有该 memo 私钥时会报错。

## 自动化冒烟测试

```bash
cd ../..                     # 回到 cubwallet-extension 根目录
npm run build:smoke
python3 scripts/smoke-dapp.py   # 或 npm run smoke:dapp
```

这个测试用无头 Chromium 加载 `dist-smoke/` 扩展,并用本地服务打开本页,全程**只用仅签名模式**,除一笔嵌套提案“只签名”外,其余审批都点“拒绝”,**不会广播任何交易**。覆盖:检测提供者、显示 chainId、连接流程、转账名称/资产解析、转账(含明文备注,确认页显示解密结果)/挂单/撤单进入审批窗口、拒绝后错误回传、任意操作面板(78 种、虚拟操作被拒、9 种代表性操作的确认页)、**全部 71 个操作表单逐个提交并进入确认页(71/71)**、提案表单添加内部操作、嵌套提案(展示 + 高风险勾选 + 只签名并检查嵌套手续费)、lock/unlock 事件。

> 测试里的签名账户是用 smoke 构建专用钩子挂上的公开示例私钥,正式构建里没有这个钩子。
