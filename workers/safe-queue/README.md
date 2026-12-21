# CubWallet Safe 队列后端

Cloudflare Workers 上的待签队列。只保存交易 JSON 和签名，不保存私钥，也不代为广播。

## 接口

- `GET /health`
- `GET /v1/accounts/1.2.x/transactions`
- `POST /v1/transactions`，正文 `{ "account": "1.2.x", "transaction": { ... } }`
- `GET /v1/transactions/:txid`
- `POST /v1/transactions/:txid/signatures`，正文 `{ "signatures": ["..."] }`
- `POST /v1/transactions/:txid/broadcasted`，正文 `{ "txid": "..." }`

允许的浏览器来源是 `https://cubwallet.github.io`，以及本地开发用的 `http://localhost` / `http://127.0.0.1`。请求体上限 64 KiB，每个 IP 每分钟最多 60 次。

写入时会校验交易结构，并按主网 chain id 恢复每条签名的公钥。合并签名时去重，不会改写 `ref_block_num`、`ref_block_prefix`、`expiration`、`operations`、`extensions`。过期且尚未标记上链的记录会在读取时删除。

## 部署

需要已登录的 Cloudflare 账户。本仓库的这次改动不会替你部署。

```bash
cd workers/safe-queue
npx wrangler login
npx wrangler kv namespace create SAFE_QUEUE
```

把命令输出的 namespace id 填进 `wrangler.toml` 的 `id`，然后：

```bash
npx wrangler deploy
```

部署成功后会得到类似 `https://cubwallet-safe-queue.<子域>.workers.dev` 的地址。前端构建时设置：

```bash
SAFE_BASE=/safe/ VITE_SAFE_QUEUE_URL=https://cubwallet-safe-queue.<子域>.workers.dev npm run safe:build
```

未设置 `VITE_SAFE_QUEUE_URL` 时，页面会降级为浏览器本地导入/导出，并给出提示。
