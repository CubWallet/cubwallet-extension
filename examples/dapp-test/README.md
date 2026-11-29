# BTS Wallet dApp 测试页

一个零构建的静态页面(`index.html` + `app.js` + `style.css`),用来在本地 Chrome 中测试 BTS Wallet 扩展的 `window.bitshares` 提供者。

## 运行

**在线版**(GitHub Pages,https,可以直接用):https://xiao93.github.io/bts-wallet/

本地运行:

钱包只会向 **https** 或 **http://localhost / http://127.0.0.1** 的顶层页面注入 `window.bitshares`,**直接双击用 `file://` 打开是不行的**。在本目录下任选一种方式起一个本地服务:

```bash
cd examples/dapp-test
python3 -m http.server 8080      # 然后打开 http://localhost:8080/
# 或
npx serve -l 8080 .              # 然后打开 http://localhost:8080/
```

前提:Chrome 已经加载了扩展(`dist/` 或解压后的 `release/bts-wallet-mvp.zip`),钱包已创建,并且添加了一个**带私钥**的账户(观察账户不能签名)。建议先在钱包里切换到**测试网**再试。

## 功能

| 区块 | 说明 |
|---|---|
| 钱包状态 | 检测 `window.bitshares`;`bts_chainId` 显示网络和 chainId;`bts_requestAccounts` 连接(弹出钱包连接确认);`bts_accounts` 查看已授权账户;选择签名账户 |
| 提交方式 | **仅签名** `bts_signTransaction`(默认,不广播,返回已签名交易和 txid)/ **签名并广播** `bts_signAndBroadcast`。在主网选择广播时,页面会先弹一次浏览器确认框 |
| 转账 | 收款方可填账户名或 `1.2.x`;资产可填符号或 `1.3.x`;按资产精度把人类可读金额换算成整数(BigInt,无浮点误差) |
| 限价挂单 | 卖出数量/资产、至少收到数量/资产、有效期(天)、fill_or_kill |
| 撤单 | 填 `1.7.x`,或点“加载我的挂单”从节点读取当前账户的挂单后点选 |
| 日志 | 每次请求的参数和结果/错误;`lock` / `unlock` / `chainChanged` 事件 |

页面**只构造 operations**,不填手续费、引用区块和过期时间,这些都由钱包补全,并在钱包审批窗口中确认。拒绝或关闭审批窗口时,页面会收到错误(`用户拒绝了请求` / `用户关闭了确认窗口`)。

### 名称和资产解析
页面会**另外直连一个公共节点(只读)**,用来把账户名转成 ID、查资产 ID 和精度、查询挂单。节点按 `bts_chainId` 返回的网络选择(主网:api.bts.mobi 等;测试网:testnet.dex.trading 等),连接后会核对 `get_chain_id`。这一步只用于填表;**最终以钱包审批窗口中从交易字节解码出的内容为准**。

### 备注(memo)
**当前钱包提供者不支持由 dApp 传入明文备注。** 原因:链上的 memo 必须用发送方的 memo 私钥做 ECDH 加密,而私钥只在钱包里,dApp 拿不到。provider 目前只是把 operation 原样序列化,没有“明文备注 → 钱包内加密”的参数。所以本页的备注输入框是禁用的。钱包弹窗里自带的“发送”页面支持加密备注。
TODO(钱包侧):为 `transfer` 增加类似 `memo: { plaintext }` 的参数,由 service worker 加密。

## 自动化冒烟测试

```bash
cd ../..                     # 回到 bts-wallet 根目录
npm run build:smoke
python3 scripts/smoke-dapp.py   # 或 npm run smoke:dapp
```

这个测试用无头 Chromium 加载 `dist-smoke/` 扩展,并用本地服务打开本页,全程**只用仅签名模式**,而且每个审批都点“拒绝”,**不会广播任何交易**。覆盖:检测提供者、显示 chainId、连接流程、转账名称/资产解析、转账/挂单/撤单进入审批窗口、拒绝后错误回传、lock/unlock 事件。

> 测试里的签名账户是用 smoke 构建专用钩子挂上的公开示例私钥,正式构建里没有这个钩子。
