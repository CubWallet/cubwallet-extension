# CubWallet P2P

法币 P2P 网页应用，目标地址是 `https://cubwallet.github.io/p2p/`。页面不保存私钥。

当前版本使用**固定商家交易多签 + 链下订单服务**。每个商家有一个固定交易多签账号，与展示保证金账号分开。正常成交链上只需 1 笔转账。放币、提现和裁决由商家或仲裁员在小熊钱包里只签名不广播，再提交给订单服务，由平台签名节点补签后广播。

## 本地

```bash
npm ci
npm run p2p:dev       # http://127.0.0.1:5190/p2p/
npm run p2p:build     # 类型检查并构建到 apps/p2p/dist
npm run p2p:preview   # http://127.0.0.1:5191/p2p/
```

部署到域名根目录时设置 `P2P_BASE=/`。

## 环境变量

- `VITE_P2P_API_BASE`：订单服务 REST 基址，默认 `/api/v1`。WebSocket 使用同一基址下的 `/stream`。
- `VITE_P2P_NODE`：只读节点，用于账户名、余额和展示保证金权限，默认 `https://api.bts.mobi`。
- `VITE_P2P_ARBITER`：单个仲裁账号，默认 `1.2.1865299`（`cwp2p-arbiter-1`）。

## 登录与接口

1. `POST /auth/challenge` 取得随机数。
2. 用 CubWallet `bts_signMessage` 签署包含域名、账号、随机数和过期时间的文本。
3. `POST /auth/login` 换取会话。

之后页面调用：

- 广告：`GET /ads`、`POST /merchant/ads`
- 订单：`POST /orders`、`GET /orders`、`GET /orders/:id`、`POST /orders/:id/accept|decline|paid|release|confirm-received|cancel|dispute|ruling`
- 聊天：`GET /orders/:id/messages`、`POST /orders/:id/messages`
- 商家：`GET /merchant/balance`、`POST /merchant/withdrawals`、`GET /merchant/deposit-address`
- 实时推送：`WS /stream`，断开后自动重连，失败时页面定时刷新

广告方向沿用原约定：`sell` 表示商家出售 USD（用户买币），`buy` 表示商家收购 USD（用户卖币）。

## 业务流程

- 买币：下单后查看商家收款方式并聊天，买家标记已付款。商家构造「交易多签 → 买家」的 `transfer`，调用 `bts_signTransaction` 只签名，提交 `POST /orders/:id/release`。
- 卖币：页面展示商家固定交易多签和订单 memo。卖家转账后，页面显示「等待链上不可逆块确认」。不可逆之前不通知商家打款。商家打法币后，必须由卖家手动确认收款；超时不会自动完成，只能申诉。
- 商家工作台分开展示固定交易多签和展示保证金，并显示链上余额、可用额度和冻结额度。空闲资金提现同样只签名后提交。
- 仲裁工作台使用单个仲裁账号，审阅聊天凭证后对放币或退币交易部分签名，提交 `POST /orders/:id/ruling`。

展示保证金仍是商家、平台、委员会三方 2-of-3，校验函数 `isDisplayAuthority` 保持不变。
