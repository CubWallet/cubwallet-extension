# BTS Wallet:BitShares MV3 浏览器扩展钱包(MVP 0.1.0)

一个面向 BitShares 的 Chrome MV3 扩展钱包最小可用版本,目标是接近 MetaMask 的安全模型:**私钥只在 service worker 里解密**,**签名前把将要签名的字节反序列化后逐项展示**,**dApp 按来源授权,没有静默自动签名**。

> ⚠️ 这是 MVP,**没有经过任何第三方审计**,请只用小额资产或测试网试用。测试时从未向主网广播过任何交易(见“测试”一节)。

---

## 1. 在 Chrome 中加载

### 方式 A:使用打包好的 zip
1. 解压 `release/bts-wallet-mvp.zip` 到任意目录(zip 根目录就是 `manifest.json`)。
2. 打开 `chrome://extensions`,打开右上角“开发者模式”。
3. 点“加载已解压的扩展程序”,选择解压后的目录。
4. 点工具栏里的扩展图标打开钱包。

### 方式 B:从源码构建
```bash
npm ci            # npm 11 默认不执行依赖的 install scripts
npm run build     # tsc 严格类型检查 + webpack(LavaMoat + SES) → dist/
npm run package   # 打包为 release/bts-wallet-mvp.zip
```
然后在 `chrome://extensions` 中加载 `dist/` 目录。要求 Chrome ≥ 116(使用 `world: "MAIN"` 内容脚本)。

### dApp 测试页
在线版:https://xiao93.github.io/bts-wallet/ 。
`examples/dapp-test/` 是零构建的测试页(连接、转账、挂单/撤单、仅签名/广播、事件日志),用 `python3 -m http.server` 起本地服务后访问 `http://localhost:8080/`,详见其中的 README。无头测试:`npm run smoke:dapp`。

### 其它命令
| 命令 | 作用 |
|---|---|
| `npm test` | 单元测试(vitest,41 项):序列化/签名/备注加密与 bitsharesjs 对拍、vault、金额、风险分级 |
| `npm run test:live` | **在线**对拍:把 12 种操作的交易发给公共节点 `get_transaction_hex`,和节点 C++ 序列化器逐字节比较(只读,不广播) |
| `npm run smoke` | 构建带测试钩子的 `dist-smoke/`,用 Playwright + Chromium(无头)加载扩展做端到端冒烟测试 |
| `python3 scripts/smoke.py dist` | 对**正式构建** `dist/` 跑冒烟测试(不含测试钩子的子集) |
| `npm run policy` | 依赖变化后重新生成 LavaMoat 策略 `lavamoat/webpack/policy.json` |

---

## 2. 功能(MVP)

- **创建钱包**:设置钱包密码,在本地创建加密 vault。
- **添加账户**(当前网络):
  - **账户名 + 密码**(参考钱包/云钱包方式):`sha256(账户名 + 角色 + 密码)` 派生 owner/active/memo 私钥,与链上权限比对,只保存匹配的私钥;不匹配就拒绝。
  - **WIF 私钥**:通过 `get_key_references` 找到关联账户,按 owner/active/memo 角色保存。
  - **观察账户**:只存账户名,用于看余额,不能签名。
- **网络**:主网 / 测试网可切换;多个 wss 节点按顺序故障转移;**每次连接都先校验 `get_chain_id`**,不一致就丢弃这个节点。
- **资产余额**:`get_account_balances` + 资产精度/符号解析,全程整数运算,不用浮点。
- **转账**:收款账户名校验、按资产精度解析金额、手续费由节点 `get_required_fees` 计算,并在确认页展示。
- **加密备注(memo)**:ECDH + AES-256-CBC,和 bitsharesjs `Aes.encrypt_with_checksum` 逐字节一致(单元测试已对拍)。需要钱包里有该账户**当前链上 memo_key** 的私钥,否则禁用。
- **收款页**:显示账户名 / ID,以及账户名的二维码。
- **签名确认窗口**:独立弹出窗口。它**把待签名的字节反序列化**后渲染,而不是使用 dApp 传来的 JSON。
  - 支持 12 种操作:`transfer`、`limit_order_create`、`limit_order_cancel`、`call_order_update`、`account_update`、`account_whitelist`、`account_upgrade`、`asset_issue`、`asset_reserve`、`vesting_balance_withdraw`、`override_transfer`、`liquidity_pool_exchange`。
  - **未知 / 未支持的操作一律拒绝**:构造时拒绝,解码时也拒绝。
  - **风险分级**:`account_update` 修改 owner/active、`asset_reserve`(销毁)、`override_transfer`、减少抵押,都标为**高风险**。高风险时必须先勾选“我已了解风险”,签名按钮才可用。
  - 显示账户名 + ID、资产符号 + ID、手续费、过期时间、原始 JSON/hex。如果本钱包密钥的权重达不到权限阈值(例如多签账户),会提示。
- **自动锁定**:`chrome.alarms` 计时(默认 15 分钟,可设 1~240 分钟,有操作就重新计时);系统锁屏(`chrome.idle` 的 `locked` 状态)时立即锁定;浏览器重启后 `storage.session` 被清空,也就是锁定。
- **dApp Provider**:`window.bitshares.request({ method, params })`,按 origin + 网络授权账户,设置页可以撤销。

### dApp 接口示例
```js
await window.bitshares.request({ method: 'bts_chainId' });          // { chainId, network }
const accounts = await window.bitshares.request({ method: 'bts_requestAccounts' }); // 弹出连接确认
await window.bitshares.request({ method: 'bts_accounts' });         // 已授权账户(锁定时返回 [])
// 只签名,不广播;fee 为 0 或省略时由钱包向节点查询
const r = await window.bitshares.request({
  method: 'bts_signTransaction',
  params: { operations: [['transfer', { from: '1.2.x', to: '1.2.y', amount: { amount: '100000', asset_id: '1.3.0' } }]] },
});
// r = { txid, broadcasted: false, signed_transaction }
// 签名并广播:method: 'bts_signAndBroadcast'
window.bitshares.on('lock', () => {}); // 事件:lock / unlock / chainChanged
```
限制:只接受 https 以及 http://localhost、http://127.0.0.1 的顶层页面;每个站点同时最多 1 个待处理请求;请求 5 分钟超时;关闭确认窗口等同于拒绝。

---

## 3. 安全设计

| 方面 | 实现 |
|---|---|
| 静态加密 | PBKDF2-HMAC-SHA256 **600,000 次**(WebCrypto)→ 256 位密钥 → **AES-256-GCM**。vault 里保存 `{kdf:{name,hash,iterations,salt}, cipher:{name,iv}}`,以后可以升级参数(例如换 Argon2id)。每个钱包 32 字节随机盐,每次加密随机 12 字节 IV。 |
| 会话 | `chrome.storage.session` **只存 PBKDF2 派生出的 vault 密钥**和解锁时间,**不存密码**。显式设置 `TRUSTED_CONTEXTS`,内容脚本读不到。锁定时删除。 |
| 私钥位置 | 只有 service worker 会解密 vault。每次签名或加密备注时才解密,用完对 `Uint8Array` 做 `fill(0)`。popup 和确认窗口**拿不到任何私钥**,只拿到公开数据、解码视图和结果。 |
| 所见即所签 | SW 在本地序列化交易,保存这段**字节**。确认窗口拿到 hex 后自己反序列化并渲染。批准时 SW 再次校验字节并重新解码,然后对 `sha256(chain_id ‖ bytes)` 签名。dApp 给的 JSON 不参与展示。 |
| 序列化正确性 | 自研 TS 序列化器(严格模式:拒绝未知字段、拒绝非空 extensions、拒绝尾部多余字节、拒绝不安全的 JS 大整数)。① 单元测试与 bitsharesjs 逐字节一致;② `npm run test:live` 与 BitShares 节点 C++ 序列化器(`get_transaction_hex`)对拍,**12/12 一致**(已在 api.bts.mobi 和 dex.iobanker.com 两个节点验证)。 |
| 签名 | `@noble/curves` secp256k1,RFC6979 确定性 nonce,low-S,并满足 graphene canonical 规则(不满足就用额外熵重签),compact 头 `27+4+recid`。冒烟测试中,扩展产出的签名用 bitsharesjs **独立重新序列化后验证**通过。 |
| 权限角色 | `account_update` 修改 owner/active 时用 **owner** 密钥签名,其它操作用 active 密钥。 |
| dApp 隔离 | MAIN world 的 `inpage.js` 只负责 postMessage;隔离 world 的 `contentscript.js` 只做转发。**origin 取自 `port.sender.origin`**(浏览器给出,页面无法伪造),只接受顶层 frame。后台 UI 接口只接受扩展页面(校验 `sender.url` 前缀),网页发起的调用会被拒绝。 |
| 无静默签名 | 每一次签名都要在确认窗口中点击确认;没有“信任站点自动批准”。 |
| 供应链 / 运行时加固 | **LavaMoat(`@lavamoat/webpack` 3.0.2)**:后台、popup、确认页三个特权上下文中,每个 npm 包都运行在 SES Compartment 里,只能访问 `lavamoat/webpack/policy.json` 中列出的全局对象(另有 `policy-override.json` 给 react-dom 补了 3 个全局)。SES `lockdown` 冻结内置对象(冒烟测试已验证 `Object.prototype` 被冻结)。页面侧脚本不做 lockdown,以免破坏网页。npm 11 默认阻止依赖的 install scripts。 |
| CSP | `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src wss:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`。没有 eval,没有远程代码,不加载外部字体。 |
| 最小权限 | 只申请 `storage`、`alarms`、`idle`;没有 `host_permissions`(WebSocket 不需要);内容脚本只匹配 https 和 localhost。 |

---

## 4. 测试(本次实际跑过的)

- `npm test`:41 项通过。内容:12 种操作共 16 个样例(含 memo、extension、多公钥/多账户/投票排序)与 bitsharesjs 逐字节一致并能往返;账户名+密码派生、WIF、TEST 前缀公钥与 bitsharesjs 一致;25 组随机签名都是 canonical 且能用 bitsharesjs 验证/恢复;memo 加密(含中文、空串、300 字节、40 组随机密钥)与 bitsharesjs 一致且可互相解密;vault 往返、错误密码、密文篡改检测;金额格式化与解析;风险分级。
- `npm run test:live`:12/12 与节点 C++ 序列化器一致。这项测试发现并修复了一个 bug:多公钥 `key_auths` 的排序规则应按 `ripemd160(sha512(pubkey))`,而不是按原始字节。
- `npm run smoke`(无头 Chromium 159,加载 `dist-smoke/`):**31/31 通过**。覆盖:
  - 扩展加载;SW 和 popup 中 SES lockdown 生效;无未捕获错误。
  - 创建钱包;用错误密码按“账户名+密码”导入被链上校验拒绝。
  - 观察账户 `committee-account` 从**主网在线节点**读取余额(53 种资产)。
  - `storage.session` 只有 `vaultKey`/`unlockedAt`;vault 参数正确;`storage.local` 中没有明文密码。
  - 锁定会清除会话密钥;错误密码被拒;解锁后余额重新加载;收款页二维码。
  - dApp:`bts_chainId`;未授权时签名被拒;连接确认页显示真实 origin;`bts_requestAccounts` 返回授权账户;`proposal_create` 被拒。
  - `bts_signTransaction`(只签名)确认页从字节解码出挂单操作并提示权重不足;签名结果经 bitsharesjs 独立验证。
  - `account_update` 修改 owner 被标为高风险,未勾选确认前按钮禁用;拒绝能传回 dApp。
  - 内部转账确认页正确解码(`init0`、0.00001 BTS)后点拒绝。
  - 切换到测试网,连接测试网节点并读取余额。
- `python3 scripts/smoke.py dist`(正式构建):**21/21 通过**,并确认正式构建里**不存在**测试钩子。

> 冒烟测试中签名用的密钥:`dist-smoke` 构建带一个 `debugImportUnchecked` 钩子,可以不经链上校验把一个公开的示例 WIF 挂到 `committee-account` 上,用来跑通签名流程。**这些签名对链上账户无效,且只调用了不广播的 `bts_signTransaction`**;涉及广播的请求全部被拒绝。正式构建通过 `__SMOKE__=false` 把钩子剔除,打包脚本也会检查。

截图见 `screenshots-docs/`:欢迎页、主网余额、收款二维码、挂单确认、高风险 `account_update` 确认、转账确认、测试网余额。

---

## 5. 已知缺口 / TODO(请勿高估)

**未验证**
- 没有用真实账户在链上广播过任何交易,主网和测试网都没有。下面三条路径都没有端到端验证过:**广播**、**owner 签名被链上接受**、**内部转账 + 加密备注**(备注只做了与 bitsharesjs 的单元对拍)。
- 只在无头 Chromium 159 中测试过,没有在桌面版 Chrome 中手工测试。

**功能缺口**
- 不能在链上注册新账户(水龙头/注册人);没有 brainkey / BIP39 / SLIP-48;没有导出私钥或备份界面。
- 没有交易历史,也没有历史备注解密。
- 只支持 12 种操作。不支持 proposal(及嵌套操作)、HTLC、blind 等;`account_update` 的 extensions(special authority)也不支持。
- 多签只做权重不足提示,不支持部分签名后导出给其他签名人。
- 没有 Beet 兼容层、没有钓鱼域名名单、没有 Ledger、不支持 Firefox。

**网络与节点**
- 节点固定顺序故障转移,没有测延迟,没有自定义节点界面,也没有多节点交叉校验。手续费、资产精度、账户名都依赖单个节点返回;确认页始终同时显示 ID,便于核对。
- CSP 的 `connect-src wss:` 允许连接任意 wss 地址,将来应收紧到节点白名单。

**会话与本地存储**
- 待确认请求存在 SW 内存里:确认窗口每 20 秒 ping 一次保活,但如果 SW 仍被浏览器回收,请求会失效,需要 dApp 重新发起。
- JS 无法保证彻底清除内存:vault 解密后的 JSON 里私钥以 hex 字符串形式短暂存在,`Uint8Array` 的清零只是尽力而为。
- 账户名、ID、公钥以明文元数据存在 `storage.local`,用于未解锁时显示;私钥只在加密 vault 里。
- 解锁失败没有限速(离线暴力破解由 PBKDF2 承担)。
- KDF 目前是 PBKDF2 600k;vault 已为升级到 Argon2id 预留了参数字段,但还没实现。

**加固与审计**
- LavaMoat:策略由工具自动生成,只人工补了 react-dom 的 3 个全局;尚未逐项审阅,也没开 `scuttleGlobalThis`;依赖升级后需要重新生成并审阅策略。
- 收款二维码用 `dangerouslySetInnerHTML` 渲染本地 `uqr` 生成的 SVG,输入只有链上账户名(`[a-z0-9.-]`),风险较低但属于例外。
- 没有第三方安全审计。

---

## 6. 目录结构

```
src/
  background/index.ts   service worker:vault、锁定、节点、交易构建、审批、dApp 路由
  background/store.ts   chrome.storage 读写(local:vault/meta/permissions;session:派生密钥)
  content/inpage.ts     window.bitshares(MAIN world)
  content/contentscript.ts  隔离 world 转发
  ui/popup.tsx          弹出页(React)
  ui/approval.tsx       确认窗口:从字节反序列化并渲染
  lib/serializer.ts     严格的 graphene 二进制序列化/反序列化
  lib/ops.ts            12 种操作定义、交易结构
  lib/describe.ts       可读化 + 风险分级
  lib/keys.ts tx.ts memo.ts vault.ts chain.ts amount.ts networks.ts hardening.ts
static/                 manifest.json、html、css、图标
lavamoat/webpack/       LavaMoat 策略(policy.json + policy-override.json)
test/                   vitest 单元测试 + test/node-hex.live.ts 在线对拍
scripts/smoke.py        Playwright 冒烟测试;scripts/verify-signed.cjs 签名独立验证;scripts/package.mjs 打包
screenshots-docs/       截图
release/bts-wallet-mvp.zip
```

许可:MIT。
