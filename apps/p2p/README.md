# CubWallet P2P

法币 P2P 的网页应用，和 `apps/trade` 并列。目标地址是 `https://cubwallet.github.io/p2p/`。页面不保存私钥，链上写入要由小熊钱包签名。这一步只读展示广告，不提交交易。

## 本地

```bash
npm ci
npm run p2p:dev       # http://127.0.0.1:5190/p2p/
npm run p2p:build     # 类型检查并构建到 apps/p2p/dist
npm run p2p:preview   # http://127.0.0.1:5191/p2p/
```

部署到域名根目录时设置 `P2P_BASE=/`。

## 数据

- 订单事件：主数据源 `https://es.bitshares.dev`。订单号用命中里的 `block_data.trx_id`。
- 广告和已发布记录：节点 `custom_operations.get_storage_info` 的当前索引，和 account_storage 一致。节点裁剪账户历史不会删掉这些当前记录。
- 备用节点的账户历史本身不带交易 ID。读取订单事件时用 `get_transaction` 计算，算法与 ES 的 trx_id 相同。虚拟操作不是用户提交的交易；下单事件不是虚拟操作。
- 只读。订单状态以操作历史和托管账户转账为准，计算在 `src/lib/machine.ts`。

## 尚未确定的账户

`src/lib/config.ts` 里的平台账户、基金会账户、仲裁人名单和评级发布账户默认为空。委员会固定为 `committee-account`（`1.2.0`）。平台账户为空时，链上的参数和仲裁人名单不会被采用，广告因为无法核对展示保证金而不展示。
