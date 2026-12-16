# CubWallet P2P

法币 P2P 的网页应用，和 `apps/trade` 并列。目标地址是 `https://cubwallet.github.io/p2p/`。页面不保存私钥。下单、接单、转入和放币都只构造操作，交给小熊钱包签名。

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
- 订单状态以操作历史和托管账户转账为准，计算在 `src/lib/machine.ts`。成交量和广告剩余数量用同一批订单。
- 下单前从平台账户的 `cwp2p.pool.v1` 挑选仍由平台单独控制、且没有被未结束订单占用的托管账户。一条记录的值可以是账户号数组或 `{ "accounts": [...] }`，键本身是账户号时也算。网页不创建账户，也不修改权限。平台还没公布可用账户时，下单按钮保持禁用。

## 尚未确定的账户

`src/lib/config.ts` 里的平台账户、基金会账户、仲裁人名单和评级发布账户默认为空。委员会固定为 `committee-account`（`1.2.0`）。平台账户为空时，链上的参数和仲裁人名单不会被采用，广告因为无法核对展示保证金而不展示。
