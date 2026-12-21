# CubWallet Safe

BitShares 链下多签协作页，目标地址是 `https://cubwallet.github.io/safe/`。页面不保存私钥。转账和导入的交易进入待签队列，成员用小熊钱包按原交易字节补签，权重足够后由浏览器广播到主网节点。

## 本地

```bash
npm ci
npm run safe:dev       # http://127.0.0.1:5200/safe/
npm run safe:build     # 类型检查并构建到 apps/safe/dist
npm run safe:preview   # http://127.0.0.1:5201/safe/
```

部署到 `/safe/` 时设置 `SAFE_BASE=/safe/`。队列后端地址用构建时变量 `VITE_SAFE_QUEUE_URL`。未设置时页面使用浏览器本地队列，并提示导入/导出。

## 站点仓库如何发布

站点仓库 `CubWallet/cubwallet.github.io` 目前会构建 `apps/trade` 和 `apps/p2p`。要把本页放到 `/safe/`，需要在该仓库的部署流程里增加与 P2P 相同的一步，本仓库的这次改动不会改站点仓库：

1. 在构建 P2P 之后执行：
   ```bash
   SAFE_BASE=/safe/ VITE_SAFE_QUEUE_URL=https://<你的-worker>.workers.dev npm run safe:build
   ```
2. 组装站点时增加目录并复制产物：
   ```bash
   mkdir -p _site/safe
   cp -r ext/apps/safe/dist/. _site/safe/
   ```
3. 如有需要，在工作流说明注释里补上 `/safe/`。

后端部署步骤见 `workers/safe-queue/README.md`。
