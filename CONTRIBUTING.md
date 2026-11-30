# 参与贡献 CubWallet · 小熊钱包 / Contributing to CubWallet


Repository: https://github.com/CubWallet/cubwallet-extension · Website: https://cubwallet.github.io/ · Docs: https://cubwallet.github.io/docs/

## 申请把资产加入兑换白名单 / Asset listing requests

钱包兑换页默认只显示白名单里的资产,按链上流动性和成交量排序,带「已验证」标记和图标。其他资产仍然可以搜索,但会标成「未验证」,名字和已验证资产相似时还会提示。

The swap picker shows whitelisted assets by default, ordered by on-chain liquidity and volume, with a verified badge and logo. Other assets can still be found by search, marked **unverified**, with a warning when the name imitates a verified asset.

白名单只影响钱包怎么显示资产,不改变链上能做什么。匹配**只看资产 ID**(1.3.x),不看代号。

### 怎么申请 / How to apply

1. **开 issue**:用「Asset listing request / 资产上架申请」模板,填写资产 ID、代号、发行账户、网站、图标和理由。
2. **或者直接提 PR**:
   - 在 `assets/whitelist.json` 里加一条:
     ```json
     {
       "network": "mainnet",
       "id": "1.3.4157",
       "symbol": "XBTSX.BTC",
       "name": "Bitcoin (XBTS gateway)",
       "issuer": "xbtsx-wallet",
       "logo": "logos/xbtsx.btc.png",
       "website": "https://xbts.io",
       "tags": ["gateway", "btc"],
       "rank": 2
     }
     ```
   - 图标放到 `assets/logos/<代号小写>.png`:**正方形 PNG,不超过 256×256、64 KB**。不接受 SVG(SVG 可以带脚本)。没有官方图标时可以先用 `python3 scripts/letter-logo.py SYMBOL assets/logos/symbol.png` 生成字母头像,并写上 `"logo_placeholder": true`。
   - 运行 `npx vite-node scripts/rank-assets.ts -- --write` 更新排名,再运行 `npx vite-node scripts/validate-whitelist.ts -- --chain` 检查。
3. CI(`.github/workflows/whitelist.yml`)会检查格式、ID 和代号不重复、图标文件,并在 api.bitshares.dev 上核对 ID、代号和发行账户是否一致。

### 收录标准 / What gets listed

- 资产 ID、代号、发行账户和链上一致。
- 有真实用途和运营方(网关资产、智能币、知名项目代币)。
- 有可用的流动池或市场。排名由 `scripts/rank-assets.ts` 根据链上数据计算,不接受手动指定名次。
- 名字仿冒其他资产的不会收录。

### 排名怎么算 / How ranking works

`scripts/rank-assets.ts` 读取全部流动池,把每个资产用 BTS 计价:

- **TVL(tvl_bts)**:资产在所有流动池里的余额 × BTS 价格。BTS 价格取它最深的 BTS 池;没有 BTS 池的资产通过一跳换算。流动池份额资产不参与排名。
- **成交量(volume_7d_bts)**:过去 7 天流动池兑换(liquidity_pool_exchange)中这个资产卖出和收到的总量,来自 ES 历史(es.bitshares.dev)。脚本也会打印 24 小时量(池统计 + 订单簿 get_24_volume)供参考。
- **分数 = tvl_bts + volume_7d_bts**,BTS 固定第 1。分数越高排名越前。

钱包每天最多从本仓库 `main` 分支读一次最新的 `assets/whitelist.json`(失败时用安装包里自带的版本),远程图标同样要通过 PNG 检查才会显示。

## 代码 / Code

- `npm test` 单元测试,`npm run smoke` 端到端冒烟测试(需要 Chrome)。
- 不要提交私钥、助记词或任何服务器配置。
