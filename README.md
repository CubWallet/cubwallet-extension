# CubWallet · 小熊钱包

BitShares MV3 浏览器扩展钱包(0.18.0)。网站:https://cubwallet.github.io/ · 交易:https://cubwallet.github.io/trade/ · dApp 测试页:https://cubwallet.github.io/test-dapp/ · 开发者文档:https://cubwallet.github.io/docs/

<p align="center"><img src="brand/logo.png" width="128" height="128" alt="CubWallet" /></p>


一个面向 BitShares 的 Chrome MV3 扩展钱包最小可用版本,目标是接近 MetaMask 的安全模型:**私钥只在 service worker 里解密**,**签名前把将要签名的字节反序列化后逐项展示**,**dApp 按来源授权,没有静默自动签名**。

> ⚠️ 这是 MVP,**没有经过任何第三方审计**,请只用小额资产或测试网试用。测试时从未向主网广播过任何交易(见“测试”一节)。

---



## CubWallet Trade 交易网页(apps/trade)

配合钱包使用的 BitShares 交易网页:发现页、代币列表、K 线/分时图、订单簿、最近成交、流动池兑换、限价单、资产页,合约页显示「即将推出」。网页不接触私钥,所有交易都通过钱包确认和签名。本地运行:`npm run trade:dev`;构建:`npm run trade:build`;截图:`screenshots-docs/trade/`。部署地址:https://cubwallet.github.io/trade/ (由 [CubWallet/cubwallet.github.io](https://github.com/CubWallet/cubwallet.github.io) 构建发布)。详见 [apps/trade/README.md](apps/trade/README.md)。

## 0.18.0 新内容(开发者文档与简化确认页)

截图:`screenshots-docs/v0.18-docs/`、`screenshots-docs/v0.18-confirm/`。

- **开发者文档:** 独立站点 https://cubwallet.github.io/docs/ (中文默认,可切换 English)。说明如何检测 `window.bitshares`、调用现有的 `bts_*` 方法、构造操作、处理错误,以及安全模型和 TypeScript 类型声明(`docs/typings/bitshares-provider.d.ts`)。只描述源码里已经实现的接口。
- **dApp 测试页补全:** 每个方法和事件都有独立区块并链到文档;新增流动池兑换和创建提案表单;右侧展示请求/响应 JSON;页头有网络指示;「签名并广播」按钮明确标成会广播。
- **确认页简化:** 转账、兑换、挂单和 dApp 请求的确认窗口先显示白话摘要(金额、资产图标、法币估值、手续费),只有真正有风险时才突出警告。原始操作、过期时间、chain_id 和字段表收到可展开的「详情」里。高风险流程仍然要输入账户名,权限变更对比和 owner 密钥提示保持可见。

## 0.17.0 新内容(改名 CubWallet · 小熊钱包)

截图:`screenshots-docs/v0.17/`。

- **新名字和新图标:** BTS Wallet 改名为 **CubWallet**(中文 **小熊钱包**),换成蓝色低多边形小熊头图标(`brand/cub-logo-source.jpg`,用 `brand/gen-icons.py` 去白底、生成 16/32/48/128/256 图标和交易网页图标)。
- **新地址:** 仓库搬到 GitHub 组织 [CubWallet](https://github.com/CubWallet),改名 `cubwallet-extension`(参照 MetaMask/metamask-extension 的命名)。旧地址 github.com/xiao93/bts-wallet 自动跳转。
- **网站:** https://cubwallet.github.io/ 首页;交易网页改名 **CubWallet Trade**,地址 https://cubwallet.github.io/trade/ ;dApp 测试页 https://cubwallet.github.io/test-dapp/ (参照 MetaMask 的 test-dapp)。
- **钱包里的链接**(交易入口、dApp 测试页、GitHub、白名单远程地址)都换成新地址。
- **dApp 接口不变:** 仍是 `window.bitshares` 和 `bts_*` 方法;提供者新增 `isCubWallet: true`,`isBtsWallet: true` 保留。
- **打包文件名:** `release/cubwallet-extension.zip`。扩展 ID 不变(manifest `key` 未改),已安装的用户升级后数据保留。

## 0.16.0 新内容(钱包内的交易站入口、盘口对齐、交易记录、默认滑点 0.5%)

截图:`screenshots-docs/v0.16/`(钱包)和 `screenshots-docs/trade/13-*` 到 `19-*`(交易网页)。

- **钱包里的 BTS Trade 入口**(位置参考 Phantom 扩展:它在顶栏放一个 "Phantom Terminal" 按钮打开 trade.phantom.com,代币详情页的操作按钮里有 "Terminal" 打开该代币的交易页):
  - 首页顶栏网络标签旁新增 K 线图标按钮,新标签页打开 https://xiao93.github.io/bts-wallet/trade/ 。
  - 资产详情页「发送 / 兑换」旁新增「交易」按钮,打开该币的交易页 `#/token/<代号>`。
  - 只在主网显示(交易网页只读主网数据)。
- **兑换默认滑点改为 0.5%**(钱包和交易网页)。
- **默认节点**:钱包和交易网页默认都是 `wss://api.bitshares.dev`,其他节点按顺序作为备用。
- **交易网页**:
  - 盘口和最近成交的价格、数量按市场固定小数位、等宽数字、右对齐,列对齐。
  - 今天以前的成交显示日期。
  - 最新价标签不再压住坐标轴价格。
  - K 线数据源:订单簿成交和流动池成交哪个点多用哪个(不合并),并标出来源。
  - 资产页新增「交易记录」:兑换、成交、挂单 / 撤单、转账,可筛选、加载更多,数据来自 ES(es.bitshares.dev),失败时改用节点,和钱包历史页逻辑相同;图标和钱包历史页一致。

## 0.15.0 新内容(历史记录操作图标)

截图:`screenshots-docs/v0.15/`。包括:
- 主网账户 abit、baozi 的真实历史记录(只读,没有广播交易)
- 交易详情弹窗标题的图标
- 全部图标示例(浅色/深色主题;这组截图用页面内示例数据,图上标有 FIXTURE)

- **历史记录图标**:每类操作有自己的线条图标,放在带颜色的圆形底上。转入、转出、转给自己、兑换、挂单、成交、取消挂单、抵押借贷、竞拍抵押品、清算、锁仓、投票、修改权限、修改备注密钥、提案(创建/批准/删除)、终身会员、注册账户、流动池注入/撤出、闪电贷、领取余额、资产操作、喂价、见证人/理事会/预算提案、锁定余额、HTLC、借贷、隐私转账各有图标;其他操作用通用图标。
- **风险提示**:高风险操作(例如修改账户权限)的图标外圈为红色。链上自动生成的虚拟操作(例如订单成交)在历史记录里不再标为高风险。
- 交易详情弹窗的标题也显示同样的图标。
- 兑换资产白名单新增 DEFI(1.3.5925,DAOswap 治理通证),按流动性排第 3;各资产排名已按最新链上数据更新。

## 0.14.0 新内容(兑换资产白名单、挂单中间价、兑换后刷新余额)

截图:`screenshots-docs/v0.14/`。包括:
- 资产选择器默认列表(已验证资产,带图标和标记)
- 搜索结果:先已验证,再未验证(按流动性排序),仿冒提示,按 ID 搜索
- 兑换前、提交后、上链后的余额变化,以及首页余额(这组截图用页面内示例数据模拟上链,没有广播交易)
- 挂单中间价、手动改价、切换交易对
- 白名单自动更新开关

- **兑换资产白名单**:`assets/whitelist.json` + `assets/logos/`,按资产 ID 匹配,随安装包打包,并每天从本仓库读取一次最新版本(可关闭)。首批收录 28 个主网资产,排名由 `scripts/rank-assets.ts` 根据流动池 TVL 和近 7 天成交量计算。申请方法见 [CONTRIBUTING.md](CONTRIBUTING.md)。
- **资产选择器**:默认列出已验证资产;搜索时先已验证,再列出最多 8 个未验证资产,按流动性排序,没有流动性的默认隐藏;名称仿冒已验证资产时给出提示;支持 1.3.x 搜索和本机自定义资产。
- **挂单中间价**:自动填入 (买一 + 卖一)/ 2,一边为空时用最新成交价或流动池价格;显示买一和卖一,可修改,可一键恢复。
- **兑换后刷新**:交易上链后自动刷新兑换页、首页、挂单和流动池的余额;成功页显示前后余额。
- **提案确认页手续费**只计算发起提案的费用。

### 白名单维护

```bash
npx vite-node scripts/rank-assets.ts                 # 打印链上流动性排名(候选)
npx vite-node scripts/rank-assets.ts -- --write      # 更新 whitelist.json 的 rank / tvl_bts / volume_7d_bts
npx vite-node scripts/validate-whitelist.ts -- --chain   # 检查格式、图标,并在链上核对 ID / 代号 / 发行账户
python3 scripts/letter-logo.py SYMBOL assets/logos/symbol.png   # 没有官方图标时生成字母头像
```

## 0.13.0 新内容(提案 / 多签、账户权限、兑换页排版)

截图:`screenshots-docs/v0.13/`。包括:
- 去中心化金融总览
- 提案列表(02b 使用示例数据,因为主网当前没有未执行的提案)
- 发起转账提案和权限提案,以及确认页
- 账户权限:active、owner 和备注密钥,修改与差异确认,无法满足阈值时的提示
- 终身会员返佣说明
- 兑换页的兑换、挂单、流动池分段
- 历史记录

修正前的兑换页截图在 `before/`。

- **提案 / 多签**
  - 支持 `proposal_create`,可以包装转账,或包装对某个账户 active / owner 权限的修改。可设置有效期和审核期:涉及理事会账户时按链上参数自动设置,修改权限默认 1 小时。
  - 待处理提案列表通过 `get_proposed_transactions` 读取当前账户的提案,也包括引用当前账户或其密钥的账户的提案。显示提案中的操作、各项批准进度和过期时间。
  - 支持 `proposal_update`,可批准或撤销批准。owner 批准需要重新输入钱包密码;钱包里没有 owner 私钥时按钮禁用。
  - 当前账户属于提案所需 active 批准时,可用 `proposal_delete` 删除提案。
- **账户权限**
  - 用 `account_update` 修改 owner、active 和备注公钥。
  - 可在钱包内生成新密钥或轮换密钥。owner 私钥存入单独加密的 owner 保险库。
  - 签名前的校验:
    - 权重合计不低于阈值
    - 成员数不超过上限
    - 公钥前缀和格式正确,所列账户存在
  - 签名前显示逐项差异,并要求输入账户名确认。修改后本钱包失去控制时,还须输入 `I UNDERSTAND`。
  - 修改 owner 必须使用 owner 私钥签名。
- **签名选钥**:只用当前链上权限中的密钥签名。新生成或已轮换掉的密钥不会产生多余签名。
- **兑换分段(Uniswap 式)**:两个框左下角约合美元、右下角余额(没有也显示 0);滑点在右上角齿轮里;下方汇率行可点击反转,网络手续费可展开查看明细。
- **兑换页的挂单、流动池分段**:与兑换分段统一卡片尺寸、边距、输入框和按钮行。挂单页显示余额和「最大」、预计得到多少,有效期可点选。
- **历史记录**严格按时间从新到旧排序,处理中的交易按提交时间插入列表。
- **升级终身会员**页增加返佣说明。
- dApp 测试页已经按操作编号列出全部操作,包括 6 account_update、22 proposal_create、23 proposal_update、24 proposal_delete,每项都有「签名」和「签名并广播」按钮,本版没有改动。

## 0.12.0 新内容(智能币、流动池注资/撤资、限价挂单、投票)

截图:`screenshots-docs/v0.12/`(去中心化金融总览、智能币借款表单与抵押率、债仓、还款、流动池注资/撤资、限价挂单与我的挂单、投票、深色外观、确认页;图标各尺寸与小狐狸对照、引导页、解锁页、智能币分段标签)。

- **智能币**:在「去中心化金融」中用抵押资产(通常为 BTS)借入 CNY、USD 等智能币(`call_order_update`),也可还款、增加或减少抵押。展示当前债仓、抵押率、MCR/MSSR、喂价与爆仓价;目标抵押率接近或低于 MCR 时给出强烈警告,达到或低于 MCR 时需输入账户名确认。支持 `target_collateral_ratio` 扩展(留空表示不修改)。已全局清算的资产只显示竞价抵押(`bid_collateral`)。数量按资产精度处理,喂价与 bitasset 数据从链上读取。
- **流动池注资 / 撤资**:`liquidity_pool_deposit` / `liquidity_pool_withdraw`,展示池内储备、份额资产、用户份额和预估数量。兑换页增加「兑换 / 挂单 / 流动池」分段,可与现有兑换一并使用。
- **限价挂单**:`limit_order_create` / `limit_order_cancel`,以及「我的挂单」列表(通过 `get_full_accounts` / `get_limit_orders` 读取)。入口在去中心化金融,也在兑换页的「挂单」分段。
- **投票**:用 `account_update` 的 `new_options` 设置投票代理,或为见证人/理事会投票(列表含得票与在任状态)。保留其它账户选项;只需 active 密钥,不需要 owner。展示投票权(余额、挂单中的核心资产、锁仓票)。
- **去中心化金融入口顺序**:智能币、流动池注资/撤资、限价挂单、锁仓、投票、闪电贷、升级终身会员。
- **图标与启动标志**:工具栏图标去掉白色圆角底,熊头本身约占 16/32/48/128 画布的 92%–96%(透明背景,16px 仍可辨认),与常见扩展图标的留白接近。引导欢迎页主标志约 144px,解锁页约 128px,页眉标志 32px。
- 安全规则不变:校验 chain_id 与过期时间,owner 密钥隔离,观察账户不能签名,高风险操作需确认。钱包内预览与页内确认,测试不向链上广播。

## 0.11.0 新内容(品牌标识、账户美元估值、节点测速、底栏与去中心化金融)

截图:`screenshots-docs/v0.11/`(扩展图标、账户列表美元估值、网络选择与节点延迟、底栏首页、去中心化金融、锁仓/闪电贷/终身会员表单、历史记录、深色外观)。

- **品牌标识**:采用低多边形蓝色熊头作为扩展图标(16 / 32 / 48 / 128,圆角方形外为透明)以及解锁、引导、关于页和 README 中的标志。原稿保存在 `brand/bear-logo-source.jpg`。
- **账户列表估值**:点击左上角账户区域打开账户列表,每项显示该账户按链上行情估算的美元总值(两位小数,懒加载并缓存约 60 秒)。
- **网络选择显示节点延迟**:选择网络时展示当前节点,并对节点做 WebSocket 连接 + 只读 `get_chain_id` 测速,显示毫秒或「不可达」。
- **节点列表**:去掉 3 个持续不可达的主网节点(`wss://cloud.xbts.io/ws`、`wss://public.xbts.io/ws`、`wss://btsws.roelandp.nl/ws`)。已保存的自定义节点不受影响。
- **底栏**:首页 / 兑换 / 去中心化金融 / 历史记录。原先首页里的「活动」迁到「历史记录」。
- **去中心化金融**:原「活动」入口改为独立的「去中心化金融」页,支持原生操作并在页内确认与模拟:投票锁仓(`ticket_create` / `ticket_update`)、闪电贷(资金池的创建/修改/删除,以及必须在同一笔交易内完成的借款+还款)、升级终身会员(`account_upgrade`,展示会费)。签名仍校验 chain_id 与过期时间,owner 密钥隔离,高风险操作需确认。
- 测试网历史:在设置中可按网络配置 Elasticsearch。公开、无需密码的测试网 ES 地址若未配置,测试网历史自动改用已校验 chain_id 的节点 history API。

## 0.10.0 新内容(发送页按 MetaMask 经典布局重做)

截图:`screenshots-docs/v0.10/`(空白发送页、已填写的浅色/深色、确认页;可与 MetaMask 13.58 经典发送页对照)。

- **发送页**(经典小狐狸布局):上方收款账户(精确名称校验、identicon 与 ID;输入为空时列出「我的账户 / 最近 / 联系人」);下方金额输入,右侧是资产选择(图标与代号,打开可搜索的非零余额列表,含数量和两位小数估值);金额下显示估值、「可用」和「最大」;再下方「备注（可选）」加密备注;底部固定取消 / 继续。确认仍在当前页(双方 identicon、金额与估值、网络手续费、备注、余额变化预览),然后居中成功卡片。
- 安全行为不变:不提示相似账户名;钱包内「最大 / 全部」不触发高风险警告;需要 owner 时仍须输入账户名和钱包密码;dApp 请求仍走独立确认窗口。

## 0.9.1 新内容(居中成功提示、估值两位小数、钱包内转账页内确认)

截图:`screenshots-docs/v0.9.1/`(居中的兑换成功页、资产列表两位小数估值、发送确认页、发送成功页)。

- **兑换 / 发送成功提示**:提交后在当前页中央显示卡片,含区块浏览器交易链接和「处理中」状态,不再顶在页面上方。
- **预估价值一律两位小数**:首页总估值和每项资产、资产详情、资产选择列表、兑换页与确认页的法币估值默认显示两位小数(例如 ≈ ¥1.23)。资产数量按该资产精度格式化并去掉末尾多余的 0。
- **钱包内转账不再弹出确认窗口**:点击「发送」进入与兑换相同的页内确认(余额变化预览、手续费、备注)。确认后由 service worker 签名并广播,再显示居中成功卡片。使用「最大 / 全部」发送全部可用余额时,只走普通确认页,不出现高风险警告,也不要求输入账户名(可有一条说明)。dApp 发起的请求仍使用独立确认窗口;若 dApp 转账会花光某资产全部余额,仍保留高风险警告并要求输入账户名。
- 原先还会弹窗的内部操作只剩已不再使用的 `prepareSwap` / `prepareTransfer`(现已改为报错,请走页内的 `executeSwap` / `executeTransfer`)。其它内部钱包操作(导入、改密、导出密钥等)本来就不走确认窗口。

## 0.9.0 新内容(会话密钥、owner 分离、兑换翻转与确认页、资产详情、发送暗色修复)

截图:`screenshots-docs/v0.9/`(兑换翻转与双边余额、兑换确认页、资产选择含数量/估值/图标、资产详情、发送暗色与精确校验、导出倒计时与遮罩、owner 签名警告与密码、会话解锁设置)。

- **解锁状态**:默认把派生后的保险库密钥只放在 service worker 内存里,后台被回收后需要重新解锁。设置里可改回「在浏览器会话中保持解锁」(写入 `chrome.storage.session`),并有安全警告。待处理的 dApp 请求在锁定后会在确认窗口提示解锁;若后台已被回收,需在 dApp 中重新发起请求。
- **导出私钥 / 备份短语**:必须再次输入钱包密码;先有 5 秒倒计时和风险提示;默认遮罩,按住才显示;只能通过复制按钮拷贝,约 30 秒后会尽量清空剪贴板(浏览器可能不允许)。隐藏时密钥或单词不会出现在 DOM 中。
- **owner 私钥分离**:owner 私钥单独加密(独立随机盐和 IV,PBKDF2 ≥ 600k + AES-GCM),普通解锁不解密。日常签名只用 active(和 memo)。需要 owner 权限时(例如修改 owner、active 不足、dApp 请求 owner)弹出全屏红色警告,必须输入账户名并再次输入钱包密码,解密后仅用于这次签名并立即擦除。现有保险库在首次解锁时迁移。账户详情显示「owner 私钥已单独保护」,并可在确认后移出钱包。
- **签名前校验**:核对节点 `chain_id` 与当前网络一致;拒绝已过期,或过期时间距区块时间超过 1 小时的交易(BitShares 链上限通常为 1 天,本钱包更严)。错误信息会明确显示。
- **内存擦除**:签名和派生后对私钥 `Uint8Array` 做 `fill(0)`。JavaScript 字符串不可变,WIF / hex 无法真正清零,只能尽快丢弃引用。
- **兑换**:增加上下互换按钮,未选择买入资产时也可把当前卖出资产(例如 BTS)移到下方。买卖两侧只要持有都显示余额。点击「兑换」进入独立确认页(可返回)。资产选择列表显示持有数量、两位小数的估算价值和代币图标;兑换表单本身也显示图标。
- **资产详情**:点击余额打开详情(图标、名称/描述、ID、发行人、精度、供应/最大供应、市场手续费、标志与权限摘要、你的余额与估值、价格、浏览器 `#/asset/<代号>` 链接),以及预填该资产的「发送」和「兑换」。
- **发送**:修复暗色主题下输入框、下拉框、预览和按钮的对比度。收款账户只校验所输入的精确名称(存在 / 不存在,存在时显示 identicon 和 ID),不再提示相似账户名。

## 0.8.0 新内容(签名前余额预览、资产图标与计价、交易处理中、双语确认、发送改进)

截图:`screenshots-docs/v0.8/`(普通转账余额预览 09、高风险全屏确认 08、资产图标与法币估值 13、网络菜单中的节点 22、发送最大与账户补全 23、处理中/已完成活动 11–12、英文确认窗口 10、助记词导入 24;其余为回归重拍)。

- **签名前余额变化预览**:在 dApp 确认窗口和钱包内发送 / 兑换确认里,根据已解码操作和 `get_required_fees` 给出白话摘要,例如「你将支出 100 BTS + 手续费 0.5 BTS,收到约 xx CNY」。已覆盖转账、限价单(最多卖出 / 至少收到)、流动池兑换 / 注入 / 取出、资产发行与销毁、注册账户手续费等。效果无法确定的操作会明确写出(例如取消限价单的退回数量、取出流动性时返还的资产取决于池状态,以及 custom 等未建模操作)。
- **高风险全屏警告**:修改账户权限、升级终身会员、更换资产发行人或资产权限标志、创建自定义权限、花光某资产全部余额、以及包装了上述操作的提案,会显示全屏红色警告,必须输入账户名才能继续(取代原来的复选框)。见证人 / 理事会 / worker 更新仍不是高风险。
- **资产图标与法币估值**:常见资产(BTS、bitCNY/CNY、USD、USDT、ETH、BTC,以及 HONEST.*、XBTSX.*、GDEX.*、IOB.* 等前缀)使用打包的本地图标;没有图标的资产用与 BitSharesScan 相同的 identicon(按代号绘制)。图标来自 [bitshares-ui](https://github.com/bitshares/bitshares-ui)(MIT,见 `static/asset-icons/LICENSE.md` 与 `SOURCES.txt`),运行时不加载远程图标。设置里可选择计价货币,默认人民币(CNY),也可选 USD、BTS 或不显示。BTS 价格来自链上 `get_ticker`(优先 CNY / HONEST.CNY,美元侧 HONEST.USD / USD / XBTSX.USDT),其他资产经与 BTS 的市场再折算。有价格时显示「≈」,没有流动性则隐藏。价格在后台缓存约 60 秒。
- **交易处理中**:发送、兑换、其它内部操作和 dApp `signAndBroadcast` 在广播后会在活动列表显示「处理中」,纳入区块后变为「已完成」(优先 `broadcast_transaction_with_callback`,并用 `get_recent_transaction_by_id` 轮询兜底)。完成或失败会发出系统通知,点击打开区块浏览器交易链接(需 `notifications` 权限)。
- **双语**:确认 / 签名窗口以及发送、兑换确认已完整中英对照;其它界面也尽量翻译。语言在设置中选择,首次安装跟随浏览器语言,非英语时回退到中文。
- **发送**:「最大」在手续费与转账为同一资产(通常是 BTS)时会扣掉手续费;收款账户支持 `lookup_accounts` 前缀补全,并即时校验存在 / 不存在,显示已解析账户的 identicon。资产下拉框只列出余额大于零的资产(与 MetaMask 类似)。
- **节点位置**:首页不再显示「节点:wss://…」整行;当前节点 URL 改到点击「主网 / 测试网」后的网络选择列表里,写在对应网络名称下面。
- **助记词 / 脑密钥导入**:与 bitshares 移动端兼容。输入按空白切分再以单个空格连接;同时派生 (1) BIP39 `mnemonicToSeed` (passphrase 为空) → BIP32 `Bitcoin seed` 主密钥 → owner `m/48'/1'/0'/0'/0'`、active `m/48'/1'/1'/0'/0'`、memo `m/48'/1'/3'/0'/0'`;(2) 传统石墨烯脑密钥:对序号 0–9 使用 `sha256(sha512(规范化文本 + " " + 序号))`,以及无序号的 `sha256(规范化文本)`。收集公钥后 `get_key_references`,由用户选择找到的账户,只导入与该账户权限匹配的密钥。密钥只在 service worker 中处理。

**模拟未覆盖的操作(会提示无法确定)**:取消/修改限价单的剩余退回、许多较少使用的操作(如 custom、断言、盲转、部分借贷/权限/票务等)。流动池注入 / 取出只能确定付出的资产或份额,返还或得到的份额取决于池状态。没有链上余额时,无法判断是否“花光全部余额”。

---

## 0.7.0 新内容(兑换页内确认、活动简化、BitSharesScan 头像、节点位置)

截图:`screenshots-docs/v0.7/`(首页节点与头像 20、简化活动 21、兑换报价 50、页内确认 50-swap-confirm、成功提示 51;其余为回归重拍)。

- **兑换**:默认滑点改为 0.1%。点击「兑换」后在同一页面显示确认摘要(支付、最低接收、流动池、费用、价格影响;价格影响 ≥3% 警告,≥10% 需勾选),不再弹出新的确认窗口。点「确认」后由 service worker 签名并广播(钱包内部操作,不是 dApp 请求)。成功后提示可点击区块浏览器链接查看 txid。首页操作按钮把「兑换」放在第一位。
- **节点**:原来在首页最下方的「节点:wss://…」改到主界面顶部(账户栏下方)。
- **活动**:每条一行(图标 + 短摘要,例如「转出 10 BTS → alice」「兑换 …」,其他操作显示中文名称 + 相对时间),去掉日期分组、来源行和行内操作 ID;点击仍打开详情或跳转浏览器。
- **账户头像**:不再用首字母色块,改为与 [BitSharesScan 账户页](https://bitsharescan.deed.page/#/account/starfish) 相同的 5×5 方块 identicon(对账户名做 djb2 风格哈希着色和格子,算法来自该站源码,本地绘制,不加载远程脚本)。

## 0.6.0 新内容(原生流动池兑换 + BitSharesScan 浏览器 + 确认窗口位置)

截图:`screenshots-docs/v0.6/`(兑换报价 50、兑换确认窗口 51、确认窗口位置 52;其余为 0.5 界面在 0.6 构建上的重拍)。

**兑换(BitShares 原生流动池,`liquidity_pool_exchange` op 63)**
- 首页“兑换”不再跳转 XBTS DEX,改为钱包内兑换页:卖出资产从余额里选(或按代号 / `1.3.x` 搜索),买入资产列表 = 与卖出资产有流动池的资产(`get_liquidity_pools_by_one_asset` 分页读取)。
- 报价完全按 bitshares-core `liquidity_pool_exchange_evaluator` 和 `database::calculate_market_fee` 计算(BigInt 整数运算):卖出资产的 maker 市场费 → 恒定乘积(新余额向上取整)→ 池兑换费 `taker_fee_percent` → 买入资产的 taker 市场费(含 `taker_fee_percent` 扩展和 `max_market_fee` 上限)。同一交易对有多个池子时默认选输出最多的,也可手动切换。
- 显示:池 ID(带浏览器链接)、份额资产、两边余额、兑换费 / 撤出费、预计得到、价格、价格影响、各项手续费;滑点 0.1% / 0.5%(默认)/ 1% / 自定义(≤50%),由此算出 `min_to_receive`。价格影响 ≥3% 警告,≥10% 需要勾选确认。报价每 20 秒刷新。
- 提交时后台重新读取池子并重算,低于最低接收就不发起;确认窗口从待签名字节解码出操作,并额外显示**流动池的链上当前状态、预计得到和最低接收**(dApp 发起的 op 63 也会显示)。
- 只做单池兑换,不做多跳路由;没有检查账户/资产白名单授权(链上会拒绝),检查了市场白名单/黑名单。
- 验证:`npm run test:swap-live`(在线只读)取 8 个活跃池子,用池子链上统计核对 ES 记录完整后,从当前状态逐笔倒推最近的兑换,**40 笔真实主网兑换的到账数量和 3 项手续费全部与链上结果逐一相同**;单元测试另含 2 笔固定的真实数据和人工构造的边界情况。**没有用钱包实际广播过兑换。**

**区块浏览器 = BitSharesScan**
- 所有链接改为 `https://bitsharescan.deed.page/#/…`:交易 `#/tx/<trx_id>`、操作 `#/op/1.11.x`、账户 `#/account/<名称>`、区块 `#/block/<高度>`、流动池 `#/pool/1.19.x`(另有 `#/asset/<代号>` 可用)。测试网用 `?network=testnet`(该站从 URL 查询参数读取网络)。
- 设置 > 高级 可按网络修改浏览器地址(只允许 https,留空 = 不显示链接,可恢复默认)。

**确认 / 连接窗口位置**
- 像 MetaMask 一样在当前浏览器窗口右上角、扩展图标下方弹出 360×620 的窗口(`left = 窗口右边 − 360 − 16`,`top = 窗口顶部 + 80`),并限制在浏览器窗口内;如果 Chrome 认为位置超出屏幕而拒绝,改用默认位置打开。

## 0.5.0 新内容(MetaMask 风格界面 + 账户历史 + 节点/偏好设置)

截图:`screenshots-docs/v0.5/`(引导 01–12,主界面 20–45)。

**引导(全页面,参照 MetaMask 13 的流程,针对 BitShares 调整)**
1. 欢迎页:右上角语言下拉(简体中文 / English),「创建新钱包」/「我已有 BitShares 账户」;条款以一行说明代替单独的条款页(少一步)。
2. 钱包密码:新密码 + 确认 + 强度条 + 必须勾选「忘记密码小熊钱包无法帮我重置」。
3. 创建路径:
   - **选择账户名**:实时按 graphene 规则校验,并只读查询链上是否已被注册;提示「高级名称」(不含数字/连字符,注册贵,公共水龙头不支持)。
   - **备份短语**:12 个 BIP39 英文单词(128 位熵),模糊遮罩,点击后显示。**它是该账户的“密码”**:按参考钱包规则 `sha256(账户名 + 角色 + 短语)` 派生 owner/active/memo,所以在本钱包或 bitshares-ui 里用「账户名 + 密码」登录(密码 = 12 个单词用空格分隔)即可恢复。**这不是 BIP32/BIP44 助记词。**
   - **确认测验**:随机 3 个空位,按顺序点选单词,全对后弹出“完全正确”提示。
   - **链上注册**:BitShares 账户必须先注册。主网提供 **公共水龙头**(bitshares-ui 兼容接口,只发送账户名和 3 个公钥);或「请他人注册」:显示 3 个公钥供注册人使用,注册后点「已注册,立即导入」;也可以「稍后再说」。测试网目前没有已知可用的公共水龙头,只显示手动方式。
4. 导入路径:账户名 + 密码(或 12 词备份短语)/ WIF 私钥 / 观察账户,可跳过。
5. 默认设置:是否用 Elasticsearch 查询历史(开关)、节点列表与测速。
6. 钱包已就绪 + 固定到工具栏提示;若账户尚未注册,提示之后如何导入。

**主界面(弹窗 360×600 与全屏视图共用)**
- 顶部左侧:**账户切换器**(头像 + 名称 ▾)和账户名/ID 复制标签;右侧:**网络按钮**(主网/测试网)和 **☰ 菜单**。
- 账户列表:搜索、切换、⋮ 菜单(重命名 = 本地备注名、复制账户名、区块浏览器、账户详情/导出私钥、移除),「添加账户」:导入(账户名+密码/备份短语、WIF、观察账户)或创建新账户(同引导中的创建流程)。
- 菜单:全屏视图(仅弹窗)、联系人、已连接站点、网络、设置、支持/GitHub、锁定。
- 首页:核心资产余额、**兑换 / 发送 / 接收**(0.6.0 起兑换为钱包内的原生流动池兑换;0.7.0 起兑换在首位,确认在页内完成)、**资产 / 活动** 两个标签。
- 活动:Elasticsearch 优先、失败自动改用节点 history API;0.7.0 起每条一行短摘要,点击显示详情(时间、区块、操作 ID、交易 ID、原始 JSON)和区块浏览器链接(0.6.0 起为 BitSharesScan)。
- 网络:选择主网/测试网;每个网络的节点列表:选择固定节点或“自动”,测速(会校验 chain_id),添加/编辑/删除自定义 `wss://` 节点,恢复默认。
- 联系人(保存前会确认链上存在该账户,发送页可直接选择)、已连接站点(断开)。
- 设置:偏好与显示(语言、主题 浅色/深色/跟随系统、隐藏零余额、默认网络);安全与密码(自动锁定、修改钱包密码 = 用新密码重新加密 vault、导出私钥——每次都要重新输入钱包密码);隐私与历史数据(ES 开关、地址、测试);高级(节点、chain_id、水龙头、浏览器);关于(版本、扩展 ID)。
- 全屏视图的路由写在地址栏 hash 中(如 `home.html#/settings/general`),刷新后保持当前页面。

**账户历史(Elasticsearch)实测结论**
- `https://es.bitshares.dev` 是 Elasticsearch(nginx 反代);**匿名只读**(角色 `bitshares-kibana-reader`),`/bitshares-*/_search` 可用,集群 / `_cat` 接口 403(不影响使用);没有 es-wrapper 风格的 REST 接口。
- 索引按月:`bitshares-2015-10` … `bitshares-2026-11`。文档含 `account_history`(`account`、`operation_id`、`sequence`)、`operation_history.op`(JSON 字符串)、`operation_type`、`operation_id_num`、`block_data.{block_num, block_time, trx_id}`。
- 查询:`term account_history.account.keyword` + `operation_id_num` 倒序 + `range lt` 游标分页(热查询约 40 ms)。CORS 允许本扩展 origin。
- `kibana.bitshares.dev`(8.19)可访问,钱包不使用。
- 失败(超时 8 s、401/403、网络错误)时改用节点 `history.get_account_history`,页面标出数据来源。

**节点**:默认 `wss://api.bitshares.dev`(实测返回主网 chain_id `4018d784…`,延迟约 10–100 ms,history API 可用)。节点、ES 地址和偏好都存在 `chrome.storage.local`(不加密,非机密)。

**SES**:SES 2.3.0 已是最新版;正式构建用 `lockdown({ reporting: 'none' })` 关闭了 “Removing intrinsics …” 控制台提示——这只影响打印,未知内置对象仍然会被移除,冻结不变(冒烟测试验证正式构建 0 条该类提示、`Object.prototype` 已冻结)。smoke 构建保留提示。

**0.5.0 的诚实限制**
- **水龙头注册没有实测**:点击会在主网真实创建账户,测试中从未调用;只验证了水龙头在线且 CORS 允许(`OPTIONS` 200)。失败时会显示水龙头返回的错误。
- 账户列表显示各账户估算美元总值(链上 ticker、两位小数)。偏好里的“计价货币”用于资产与发送/兑换页的估值显示;语言只覆盖新界面,**签名确认窗口仍是中文**,dApp 测试页仍是中文。
- 测试网没有 ES 和区块浏览器链接;`testnet.xbts.io` 节点测速超时。
- 导出私钥会把 WIF 发给扩展页面显示(需要钱包密码);这是相对“私钥只在 SW”原则的有意例外,与 MetaMask 相同。
- CSP `connect-src` 允许钱包连接节点、历史查询和注册服务所需的地址。

---

## 1. 在 Chrome 中加载

### 方式 A:使用打包好的 zip
1. 解压 `release/cubwallet-extension.zip`(v0.16 及以前叫 `bts-wallet-mvp.zip`) 到任意目录(zip 根目录就是 `manifest.json`)。
2. 打开 `chrome://extensions`,打开右上角“开发者模式”。
3. 点“加载已解压的扩展程序”,选择解压后的目录。
4. **首次安装会自动打开“创建 / 导入钱包”标签页**(`home.html#onboarding`,类似 MetaMask)。按步骤完成即可;完成页会提示把扩展固定到工具栏。

> **扩展 ID 已固定**:从 0.4.0 起 `manifest.json` 带有公钥 `key`,无论解压到哪个目录,扩展 ID 都是 **`fcbagonpcgehhmhfflokjjfkdehclfpi`**。
> 0.3.0 及更早版本的 ID 由目录路径决定,所以升级到 0.4.0 时 **ID 会变一次**。Chrome 按扩展 ID 存储数据,**旧 ID 下的钱包(加密 vault、账户、站点授权)不会带到新 ID**:请用账户密码或私钥在新版本里重新导入;旧版本的数据在你移除旧扩展前仍在旧 ID 下。

### 方式 B:从源码构建
```bash
npm ci            # npm 11 默认不执行依赖的 install scripts
npm run build     # tsc 严格类型检查 + webpack(LavaMoat + SES) → dist/
npm run package   # 打包为 release/cubwallet-extension.zip
```
然后在 `chrome://extensions` 中加载 `dist/` 目录。要求 Chrome ≥ 116(使用 `world: "MAIN"` 内容脚本)。

### 开发者文档与 dApp 测试页
独立开发者文档(中 / 英,静态站点):https://cubwallet.github.io/docs/ 。源码在 `docs/`,构建:`npm run docs:build`(输出 `docs-dist/`,不入库)。TypeScript 类型声明:`docs/typings/bitshares-provider.d.ts`。

在线测试页:https://cubwallet.github.io/test-dapp/ 。
`examples/dapp-test/` 是零构建的测试页(连接 / 本页断开、转账(含明文备注)、挂单/撤单、流动池兑换、创建提案、**每种操作一个独立表单(71 种可提交 + 7 种虚拟操作说明)**、高级原始 JSON 面板、仅签名/广播、请求与响应 JSON、事件日志),用 `python3 -m http.server` 起本地服务后访问 `http://localhost:8080/`,详见其中的 README。无头测试:`npm run smoke:dapp`。

### 其它命令
| 命令 | 作用 |
|---|---|
| `npm test` | 单元测试(vitest,480 项):全部 78 种操作往返、66 种与 bitsharesjs 逐字节对拍、模拟计算与最大金额、助记词/脑密钥派生、资产图标、法币换算、所需权限、虚拟操作拒绝、嵌套提案展示、签名/备注加密、vault、金额 |
| `npm run test:live` | **在线**对拍:全部 78 种操作 + 11 个边界样例(共 89 个)发给公共节点 `get_transaction_hex`,和节点 C++ 序列化器逐字节比较(只读,不广播) |
| `npm run check:reflect` | 与 bitshares-core 源码的 `FC_REFLECT` 比对每个操作的字段名和顺序(需要本地 bitshares-core 源码,`BTS_CORE=路径`) |
| `npm run gen:forms` | 从钱包序列化器类型自动生成测试页的表单 schema `examples/dapp-test/op-forms.js`(中文字段名 + 示例默认值;默认值里的账户/资产名会向公共节点只读查询) |
| `npm run gen:templates` | 从 `test/fixtures/op-samples.ts` 生成测试页的操作模板 `examples/dapp-test/op-templates.js` |
| `npm run smoke` | 构建带测试钩子的 `dist-smoke/`,用 Playwright + Chromium(无头)加载扩展做端到端冒烟测试 |
| `python3 scripts/smoke_ui.py dist-smoke` | 界面冒烟 + 截图(`screenshots-docs/v0.6/`):创建路径引导(不注册)、全部主界面页面 |
| `npm run test:swap-live` | **在线只读**:真实主网流动池兑换倒推验证报价公式(不签名、不广播) |
| `xvfb-run -a -s "-screen 0 1920x1080x24" python3 scripts/smoke_popup_position.py dist` | 有界面(Xvfb)检查确认窗口位置(无头模式没有真实窗口坐标) |
| `npm run test:history-live` | **在线只读**:api.bitshares.dev chain_id、错误链节点被拒、测试网节点、ES 匿名可读、ES 两页倒序、与节点 history API 逐条一致、ES 失败回退 |
| `python3 scripts/smoke.py dist` | 对**正式构建** `dist/` 跑冒烟测试(不含测试钩子的子集) |
| `npm run docs:build` | 把 `docs/` 里的中 / 英文档构建到 `docs-dist/`(零额外依赖) |
| `npm run policy` | 依赖变化后重新生成 LavaMoat 策略 `lavamoat/webpack/policy.json` |

---

## 2. 功能(MVP)

- **首次安装引导(全页面)**:`chrome.runtime.onInstalled` 只在 `reason === 'install'` 且还没有钱包时打开 `home.html#onboarding`;**更新 / 重新加载不会再打开**。流程见上文“0.5.0 新内容”。
- **还没有钱包时点工具栏图标**:弹窗不再显示创建表单,而是打开或聚焦已有的引导标签页,然后自动关闭。
- **全页面视图**:弹窗 ☰ 菜单里的「全屏视图」会在标签页中打开 `home.html`(已打开就切换过去),功能和弹窗相同。

- **创建钱包**:设置钱包密码,在本地创建加密 vault。
- **添加账户**(当前网络):
  - **账户名 + 密码**(参考钱包/云钱包方式):`sha256(账户名 + 角色 + 密码)` 派生 owner/active/memo 私钥,与链上权限比对,只保存匹配的私钥;不匹配就拒绝。
  - **WIF 私钥**:通过 `get_key_references` 找到关联账户,按 owner/active/memo 角色保存。
  - **观察账户**:只存账户名,用于看余额,不能签名。
- **网络**:主网 / 测试网可切换;多个 wss 节点按顺序故障转移;**每次连接都先校验 `get_chain_id`**,不一致就丢弃这个节点。
- **资产余额**:`get_account_balances` + 资产精度/符号解析,全程整数运算,不用浮点。
- **转账**:收款账户名校验、按资产精度解析金额、手续费由节点 `get_required_fees` 计算,并在确认页展示。
- **加密备注(memo)**:ECDH + AES-256-CBC,和 bitsharesjs `Aes.encrypt_with_checksum` 逐字节一致(单元测试已对拍)。需要钱包里有该账户**当前链上 memo_key** 的私钥,否则禁用。
- **dApp 明文备注**:dApp 可以在 `transfer`、`override_transfer`、`asset_issue`、`withdraw_permission_claim` 的 `memo`,以及 `htlc_create` 的 `extensions.memo` 里直接传字符串(或 `{ plaintext }`),包括提案中的嵌套操作。钱包在 service worker 里用**发送方的 memo 私钥**加密,确认页显示解密后的明文。
- **收款页**:显示账户名 / ID,以及账户名的二维码。
- **签名确认窗口**:独立弹出窗口。它**把待签名的字节反序列化**后渲染,而不是使用 dApp 传来的 JSON。
  - **覆盖 BitShares-Core 7.0 的全部 78 种操作(id 0~77)**:71 种可签名;7 种虚拟操作(`fill_order`、`asset_settle_cancel`、`fba_distribute`、`execute_bid`、`htlc_redeemed`、`htlc_refund`、`credit_deal_expired`)只能解码展示,**钱包拒绝签名**(嵌套在提案里也拒绝)。
  - id ≥ 78 的未知操作一律拒绝:构造时拒绝,解码时也拒绝。字段严格:未知字段、缺字段、尾部多余字节都拒绝。
  - 每个操作都有**中文摘要**、逐字段明细(字段中文名 + 原名)、手续费、**签名所需权限**(按 bitshares-core `operations.cpp` 的规则计算 active / owner / 公钥 / 盲输入权限)。
  - **提案 `proposal_create`**:递归解码 `proposed_ops`(最多 3 层),在确认页中嵌套展示,整体风险取嵌套操作的最高值;嵌套操作的手续费也由节点递归计算(`get_required_fees` 返回嵌套结果)。`proposal_update` / `proposal_delete` 会从链上读取提案内容一并展示(注明“来自链上,非本交易字节”)。
  - **风险分级**:普通 / 注意 / 高风险。任何需要 OWNER 权限的操作、任何带“⚠️”警告的操作都会升为高风险;高风险时必须先勾选“我已逐项核对”,签名按钮才可用。
  - 显示账户名 + ID、资产符号 + ID、手续费、过期时间、原始 JSON/hex。如果本钱包密钥的权重达不到权限阈值(例如多签账户),会提示。
- **自动锁定**:`chrome.alarms` 计时(默认 15 分钟,可设 1~240 分钟,有操作就重新计时);系统锁屏(`chrome.idle` 的 `locked` 状态)时立即锁定;浏览器重启后 `storage.session` 被清空,也就是锁定。
- **dApp Provider**:`window.bitshares.request({ method, params })`,按 origin + 网络授权账户,设置页可以撤销。

### dApp 接口示例
完整的方法、事件、错误和操作示例见[开发者文档](https://cubwallet.github.io/docs/)。下面是最短示例:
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
// 明文备注(钱包内加密):{ from, to, amount, memo: '订单 #123' }
// 提案(嵌套操作也用 [名称, 数据]):
// ['proposal_create', { fee_paying_account: '1.2.x', expiration_time: '2030-01-01T00:00:00',
//    proposed_ops: [['transfer', {...}]], extensions: [] }]
window.bitshares.on('lock', () => {}); // 事件:lock / unlock / chainChanged
```
限制:只接受 https 以及 http://localhost、http://127.0.0.1 的顶层页面;每个站点同时最多 1 个待处理请求;请求 5 分钟超时;关闭确认窗口等同于拒绝。

---

## 3. 安全设计

| 方面 | 实现 |
|---|---|
| 静态加密 | PBKDF2-HMAC-SHA256 **600,000 次**(WebCrypto)→ 256 位密钥 → **AES-256-GCM**。vault 里保存 `{kdf:{name,hash,iterations,salt}, cipher:{name,iv}}`,以后可以升级参数(例如换 Argon2id)。每个钱包 32 字节随机盐,每次加密随机 12 字节 IV。 |
| 会话 | `chrome.storage.session` **只存 PBKDF2 派生出的 vault 密钥**和解锁时间,**不存密码**。显式设置 `TRUSTED_CONTEXTS`,内容脚本读不到。锁定时删除。 |
| 私钥位置 | 只有 service worker 会解密 vault。每次签名或加密备注时才解密,用完对 `Uint8Array` 做 `fill(0)`。popup 和确认窗口平时**拿不到任何私钥**;唯一例外是用户在「导出私钥」里重新输入钱包密码后,SW 把该账户的 WIF 发给扩展页面显示。 |
| 所见即所签 | SW 在本地序列化交易,保存这段**字节**。确认窗口拿到 hex 后自己反序列化并渲染。批准时 SW 再次校验字节并重新解码,然后对 `sha256(chain_id ‖ bytes)` 签名。dApp 给的 JSON 不参与展示。 |
| 序列化正确性 | 自研 TS 序列化器(严格模式:拒绝未知字段和缺字段、拒绝未知 extension、拒绝尾部多余字节、拒绝不安全的 JS 大整数)。三重校验,见下文“操作覆盖与验证状态”。 |
| 签名 | `@noble/curves` secp256k1,RFC6979 确定性 nonce,low-S,并满足 graphene canonical 规则(不满足就用额外熵重签),compact 头 `27+4+recid`。冒烟测试中,扩展产出的签名用 bitsharesjs **独立重新序列化后验证**通过。 |
| 权限角色 | 按 bitshares-core 的所需权限规则:需要 owner 的账户用 **owner** 密钥(如 `account_update` 改 owner、`asset_update_issuer`、`proposal_update` 的 owner 批准),其它用 active(没有 active 私钥时退回 owner);`balance_claim`、`proposal_update` 的公钥批准用对应公钥。dApp 请求涉及的每个账户都必须已授权给该站点,且钱包里有私钥。 |
| dApp 隔离 | MAIN world 的 `inpage.js` 只负责 postMessage;隔离 world 的 `contentscript.js` 只做转发。**origin 取自 `port.sender.origin`**(浏览器给出,页面无法伪造),只接受顶层 frame。后台 UI 接口只接受扩展页面(校验 `sender.url` 前缀),网页发起的调用会被拒绝。 |
| 无静默签名 | 每一次签名都要在确认窗口中点击确认;没有“信任站点自动批准”。 |
| 供应链 / 运行时加固 | **LavaMoat(`@lavamoat/webpack` 3.0.2)**:后台、popup、确认页三个特权上下文中,每个 npm 包都运行在 SES Compartment 里,只能访问 `lavamoat/webpack/policy.json` 中列出的全局对象(另有 `policy-override.json` 给 react-dom 补了 3 个全局)。SES `lockdown` 冻结内置对象(冒烟测试已验证 `Object.prototype` 被冻结)。页面侧脚本不做 lockdown,以免破坏网页。npm 11 默认阻止依赖的 install scripts。 |
| CSP | `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src wss: https:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`。没有 eval,没有远程代码,不加载外部字体。 |
| 最小权限 | 只申请 `storage`、`alarms`、`idle`;没有 `host_permissions`(WebSocket 不需要);内容脚本只匹配 https 和 localhost。 |

---

## 4. 操作覆盖与验证状态

共 **78 种**(BitShares-Core 7.0,id 0~77):**71 种可签名 + 7 种虚拟操作(只解码,拒绝签名)**。

| 校验方式 | 结果 |
|---|---|
| 节点 C++ 序列化器 `get_transaction_hex`(`npm run test:live`) | **78/78 种操作 + 11 个边界样例,89/89 逐字节一致**,另做“节点 hex → 本地解码 → 再编码”往返;在 api.bts.mobi 和 dex.iobanker.com 两个主网节点验证 |
| bitshares-core 源码 `FC_REFLECT` 字段名/顺序(`npm run check:reflect`,commit e52a11d) | 78/78 一致 |
| bitsharesjs 逐字节对拍(`npm test`) | 66 种一致(其中 5 种 bitsharesjs 缺少新 extension 字段,清空 extensions 后对比:`limit_order_create`、`account_create`、`asset_update`、`asset_publish_feed`、`credit_offer_accept`) |
| bitsharesjs 无法对拍的 12 种(只有节点校验) | `fill_order`、`asset_settle_cancel`、`htlc_redeemed`、`htlc_refund`(bjs 结构过旧);`fba_distribute`(bjs 缺类型);`committee_member_update_global_parameters`(bjs 手续费表过旧);`custom_authority_create/update/delete`(bjs 实现有问题);`liquidity_pool_update`、`credit_deal_update`、`limit_order_update`(bjs 没有) |

按组:
- 转账/市场:transfer、override_transfer、limit_order_create/cancel/update、call_order_update、bid_collateral、asset_settle —— 节点 ✓、bjs ✓(limit_order_update 只有节点)。
- 账户:account_create/update/whitelist/upgrade/transfer(含 special authority、buyback 扩展)—— 节点 ✓、bjs ✓(account_create 扩展只有节点)。
- 资产:asset_create/update/update_bitasset/update_feed_producers/issue/reserve/fund_fee_pool/global_settle/publish_feed/claim_fees/claim_pool/update_issuer —— 节点 ✓、bjs ✓(部分新扩展只有节点)。
- 提案:proposal_create(含嵌套)/update/delete —— 节点 ✓、bjs ✓。
- 见证人/理事会/预算项目/投票锁仓:witness_*、committee_member_*、worker_create、ticket_create/update —— 节点 ✓;理事会全局参数只有节点。
- 归属余额/提款权限/余额领取/custom/assert:节点 ✓、bjs ✓。
- HTLC:htlc_create(含备注扩展)/redeem/extend 节点 ✓、bjs ✓;虚拟 htlc_redeemed/htlc_refund 只有节点。
- 隐私转账:transfer_to_blind、blind_transfer、transfer_from_blind —— 节点 ✓、bjs ✓。
- 自定义权限 custom_authority_*(含递归限制条件)—— 只有节点 ✓。
- 流动池 liquidity_pool_*、无息借贷 samet_fund_*、借贷 credit_offer_* / credit_deal_* —— 节点 ✓、bjs ✓(liquidity_pool_update、credit_deal_update 只有节点)。

风险基线(另有动态升级:需要 OWNER、带 ⚠️ 警告、嵌套高风险都会升为高风险):
- **高风险**:account_transfer、asset_reserve、asset_global_settle、asset_update_issuer、override_transfer、proposal_update、withdraw_permission_create/update、committee_member_update_global_parameters、transfer_to_blind、blind_transfer、transfer_from_blind、custom_authority_create/update。
- **普通**:transfer、limit_order_create/cancel/update、withdraw_permission_claim/delete、vesting_balance_withdraw、assert、asset_claim_fees、htlc_redeem/extend、liquidity_pool_deposit/withdraw/exchange、samet_fund_repay、credit_deal_repay/update。
- 其余为**注意**。

**未验证 / 限制(请勿高估)**
- 以上只证明了**字节编码**正确。没有任何一种操作在链上真实广播过,所以链上是否接受(业务规则、权限、owner 签名)都**未验证**。
- 中文摘要和风险分级是人工编写的,没有经过第三方审阅。
- 隐私转账:能解码和签名,但钱包不管理盲转账的一次性密钥(stealth),dApp 请求所需的盲输入密钥必须属于已授权账户,实际基本用不上。
- `proposal_update` / `proposal_delete` 展示链上提案内容的路径只有单元测试,冒烟测试没覆盖(需要真实存在的提案)。
- 明文备注:冒烟测试只端到端跑了 `transfer`;其它 4 种操作走同一段代码,没有单独端到端测试。
- 链上提案里嵌套操作的备注不解密。

---

## 5. 测试(本次实际跑过的)

- `npm test`:**330 项通过**(0.13.0 新增:权限校验(阈值可满足、权重范围、重复、不得引用自己、成员上限、公钥前缀)、权限差异与本钱包控制判断、审核期规则、提案创建/批准/删除的钱包内白名单、历史记录按时间排序与处理中交易插入位置、带权限的 account_update 序列化往返;0.12.0 新增:智能币抵押率/清算价/全局清算判定、流动池注资与撤资报价、投票选项保留备注公钥并拒绝改权限、限价单价换算、以及上述操作的钱包内白名单;0.11.0 新增:钱包内 DeFi 操作白名单与闪电贷必须同笔借入/偿还、锁仓类型、终身会员升级校验、账户美元合计、已下线内置节点被规范化移除;0.10.0 新增:发送金额/法币切换与余额不足校验;0.9.1 新增:全部余额转账在钱包内确认时不升级为高风险;0.9.0 新增:owner 私钥分离与迁移、交易过期/chain_id 校验、私钥清零、兑换翻转;0.8.0 新增:交易模拟与最大可发送金额、资产图标查找、链上法币价格换算、助记词/脑密钥派生与 bitsharesjs 及独立 BIP32 向量对拍;0.7.0 新增:BitSharesScan identicon 哈希/格子、活动一行摘要;0.6.0 新增:流动池报价公式(真实数据 + 边界)、市场费、滑点、选池、市场黑白名单、窗口位置计算、浏览器地址校验与路由;0.5.0 新增:节点/ES 设置与偏好校验、ES 历史客户端(模拟)、备份短语与 bitsharesjs `PrivateKey.fromSeed` 对拍、账户名规则)。全部 78 种操作编码→解码→再编码一致且都能生成中文摘要;66 种与 bitsharesjs 逐字节一致;所需权限规则(account_update 只改 active 不需要 owner、asset_update_issuer 需要 owner、理事会参数由 1.2.0 付费、盲转账由 1.2.4 付费 + 输入权限、balance_claim 公钥、proposal_update 批准);虚拟操作(含嵌套)被拒;嵌套提案展示与风险;以及 0.1.0 已有的密钥派生、签名、memo 加密、vault、金额测试。
- `npm run test:live`:**89/89** 与节点 C++ 序列化器一致(api.bts.mobi、dex.iobanker.com)。
- `npm run check:reflect`:78 种操作,0 处字段不一致。
- `npm run smoke`(无头 Chromium,`dist-smoke/`):**92/92 通过**。0.12.0 兑换页增加挂单/流动池分段后,原兑换检查(含页内确认且不广播)全部仍通过。0.11.0 将底栏「活动」改为「历史记录」、首页资产走「首页」标签后全部原检查仍通过。0.10.0 新增:经典发送页(收款账户+金额/资产+备注、确认)、资产搜索、余额不足提示、与 MetaMask 对照图;0.9.1 新增:页内发送确认且不弹窗、「最大」不触发高风险墙、居中成功提示、估值两位小数;0.9.0 新增:内存解锁、兑换翻转与独立确认页、资产详情、发送精确校验;0.8.0 新增:确认窗口余额预览、高风险需输入账户名、网络菜单显示当前节点、发送最大/补全/只列出非零余额、英文确认窗口、活动处理中/已完成(注入)、助记词导入页;0.7.0 新增:默认滑点 0.1%、点击兑换在同一页显示确认且不弹出新窗口(未点确认,没有广播)、活动列表一行短摘要。0.6.0 新增:交易详情的交易/操作/区块链接是 BitSharesScan 路由;兑换页 BTS→CNY 报价显示池 ID、份额资产、余额、费用、最低接收,改 1% 滑点后最低接收变小,点击兑换打开确认窗口,确认窗口解码出 `liquidity_pool_exchange`、池子和与界面一致的最低接收,然后**拒绝**(不广播)。0.5.0 新增:默认节点 api.bitshares.dev;活动标签从 ES 读取 15 条、加载更多严格更旧且不重复、交易详情含 blocksights 链接;ES 地址失效时回退节点;网络页测速、拒绝 ws://、自定义节点增改删并持久化、错误链节点报告 chain_id 不符;偏好(深色 + English)保存并生效;菜单锁定/解锁。0.4.0 新增:扩展 ID 等于由 manifest `key` 算出的固定 ID;全新安装自动打开 `home.html#onboarding`;没有钱包时打开弹窗会切到已有的引导标签页并关闭自己(不会开第二个);在全页面完成创建钱包后,全页面和弹窗都显示钱包;`onInstalled` 处理函数收到 `update` / `chrome_update` / `shared_module_update` 时不打开引导页(对照:`install` 会打开);弹窗有展开视图按钮。
  - 限制:无头 Chromium 无法对命令行加载的扩展做真正的 `chrome.runtime.reload()` 或版本更新(重新加载后扩展被禁用,重启浏览器又会触发 install)。所以“更新不重新打开”是通过 smoke 构建专用钩子 `debugOnInstalled` **调用同一个处理函数**验证的,不是真实的更新事件。
- `npm run smoke:dapp`:**38/38 通过**。0.3.0 新增:**71/71 个操作表单用默认值构造出的操作都能通过钱包校验并进入确认窗口**(全部点拒绝,不广播);7 种虚拟操作只显示说明、没有提交按钮;提案表单用“添加内部操作”复用其它操作的表单(确认页显示 3 个嵌套操作)。0.2.0 起的覆盖:
  - 转账带明文备注 → 钱包加密 → 确认页显示解密后的明文;
  - 任意操作面板列出 78 种操作;`fill_order`(虚拟)被钱包拒绝;
  - 9 种代表性操作进入确认页并显示中文摘要/风险:asset_update_issuer(OWNER + 高风险)、htlc_create、liquidity_pool_exchange、credit_offer_create、custom_authority_create、ticket_create、vesting_balance_create、committee_member_update_global_parameters、account_upgrade(全部点拒绝);
  - `proposal_create`(嵌套 transfer + account_update owner):确认页展示 2 个嵌套操作,风险为高,未勾选前签名按钮禁用;**只签名不广播**后,返回的交易中外层和嵌套操作的手续费都已由节点填好。
- `python3 scripts/smoke.py dist`(正式构建):**45/45 通过**,并确认正式构建里**不存在**测试钩子、控制台没有 SES “Removing intrinsics” 提示。
- `python3 scripts/smoke_ui.py dist-smoke`:**43/43 通过**(关于页显示 0.12.0)(正式构建 `dist`:38/38;0.6.0 新增 设置 > 高级 浏览器地址:默认值、拒绝 http、保存自定义、恢复默认;跳过需要测试钩子的导出私钥)。引导创建路径:语言切换、密码复选框、账户名(已注册/非法/高级/可用)、短语遮罩与显示、测验、注册页(水龙头按钮存在但**未点击**、手动公钥)、默认设置 ES 开关、完成页;主界面:WIF 无关联账户被拒、两个观察账户切换、重命名、联系人(不存在的账户被拒)、自动锁定、修改密码(旧密码错误被拒 → 成功 → 旧密码导出私钥失败、新密码成功)、深色/英文、全屏视图路由刷新保持、用新密码解锁。
- `npm run test:history-live`:全部通过(在线只读)。
- `npm run test:swap-live`:全部通过(在线只读,40 笔真实兑换逐一相同;实时报价 100 BTS → CNY)。
- `smoke_popup_position.py`(Xvfb 有界面 Chromium,正式构建):5/5 通过:浏览器窗口 (200,100,1400×900) 时确认窗口为 (1224,180,360×620)。没有在真实桌面 Chrome 上手工看过。

> 冒烟测试中签名用的密钥:`dist-smoke` 构建带一个 `debugImportUnchecked` 钩子,可以不经链上校验把一个公开的示例 WIF 挂到 `committee-account` 上,用来跑通签名流程。**这些签名对链上账户无效,且只调用了不广播的 `bts_signTransaction`**;涉及广播的请求全部被拒绝。正式构建通过 `__SMOKE__=false` 把钩子剔除,打包脚本也会检查。

0.5 界面截图见 `screenshots-docs/v0.5/`。旧截图见 `screenshots-docs/`:欢迎页、主网余额、收款二维码、挂单确认、高风险 `account_update` 确认、转账确认、测试网余额、嵌套提案确认(`approval-proposal.png`)、dApp 测试页。

---

## 6. 已知缺口 / TODO(请勿高估)

**未验证**
- 没有用真实账户在链上广播过任何交易,主网和测试网都没有。下面这些都没有在链上验证过:**广播**、**owner 签名被链上接受**、任何操作被链上接受;加密备注只做了与 bitsharesjs 的单元对拍和冒烟测试中的钱包内解密。
- 只在无头 Chromium 159(以及 Xvfb 下的有界面 Chromium,仅窗口位置)中测试过,没有在桌面版 Chrome 中手工测试。
- 兑换:报价公式已与 40 笔真实链上兑换对上,但**钱包从未实际广播过兑换**;池子状态在签名到上链之间可能变化,由最低接收兜底。

**功能缺口**
- 新账户注册只接了公共水龙头(未实测)和手动注册;备份短语是“账户密码”方案,不是 brainkey / BIP44 / SLIP-48 派生。
- 有账户历史(ES + 节点回退),但历史里的备注不解密;没有按类型筛选。
- 盲转账(stealth)不管理一次性密钥。
- 多签只做权重不足提示,不支持部分签名后导出给其他签名人。
- 没有 Beet 兼容层、没有钓鱼域名名单、没有 Ledger、不支持 Firefox。

**网络与节点**
- 节点可手动选择/测速/自定义,但“自动”模式仍按列表顺序故障转移(不按延迟),也没有多节点交叉校验。手续费、资产精度、账户名都依赖单个节点返回;确认页始终同时显示 ID,便于核对。
- CSP 的 `connect-src wss: https:` 允许连接任意 wss/https 地址(为了可编辑的节点、ES 和水龙头),将来可收紧。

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

## 7. 扩展签名私钥(固定 ID 用)

- 公钥写在 `static/manifest.json` 的 `key` 字段(可以公开),扩展 ID = `fcbagonpcgehhmhfflokjjfkdehclfpi`。
- **对应的 RSA-2048 私钥不在仓库里**。它保存在开发机(box)上的 `/home/box/agent-data/bts-wallet-keys/bts-wallet-extension.pem`(目录权限 700,文件权限 600)。同目录还有 `pub.der` / `pub.b64` / `extension-id.txt`。
- 以后打包 `.crx`(`chrome --pack-extension=dist --pack-extension-key=…pem`)或上架 Chrome Web Store 时会用到这个私钥。上架时如何保持同一个 ID,请以 Web Store 当时的文档为准。**私钥丢失后无法再生成同一个 ID,泄露后别人可以发布同 ID 的扩展**,请另外做安全备份。

## 8. 目录结构

```
src/
  background/index.ts   service worker:vault、锁定、节点、交易构建、审批、dApp 路由
  background/store.ts   chrome.storage 读写(local:vault/meta/permissions;session:派生密钥)
  content/inpage.ts     window.bitshares(MAIN world)
  content/contentscript.ts  隔离 world 转发
  ui/popup.tsx          入口与路由(popup.html / home.html 共用)、解锁页
  ui/onboarding.tsx     首次安装引导(全页面);create-account.tsx 账户名→短语→测验→注册;import-account.tsx
  ui/home.tsx accounts.tsx screens.tsx networks.tsx settings.tsx history.tsx  主界面各页
  ui/prefs.tsx kit.tsx  偏好/主题/双语 t(zh,en)、通用组件
  ui/approval.tsx       确认窗口:从字节反序列化并渲染
  lib/serializer.ts     严格的 graphene 二进制序列化/反序列化
  lib/ops.ts            全部 78 种操作定义、交易结构、所需权限
  lib/describe.ts       中文摘要、逐字段展示、嵌套提案、风险分级
  lib/settings.ts       节点/ES/偏好模型与校验;lib/history.ts ES + 节点历史客户端
  lib/backup.ts account-name.ts  备份短语、账户名规则
  lib/keys.ts tx.ts memo.ts vault.ts chain.ts amount.ts networks.ts hardening.ts
static/                 manifest.json、html、css、图标
lavamoat/webpack/       LavaMoat 策略(policy.json + policy-override.json)
assets/                 兑换资产白名单 whitelist.json(含 JSON Schema)和图标 logos/
test/                   vitest 单元测试 + test/node-hex.live.ts 在线对拍;test/fixtures/op-samples.ts 全部操作样例
scripts/smoke.py        Playwright 冒烟测试;scripts/verify-signed.cjs 签名独立验证;scripts/package.mjs 打包
screenshots-docs/       截图
release/cubwallet-extension.zip
```

许可:MIT。
