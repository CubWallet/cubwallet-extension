# CubWallet 管理页

宽屏网页，用来管理扩展弹窗里放不下的复杂功能。目标地址是 `https://cubwallet.github.io/manage/`。

页面不保存私钥。它读取公开链上数据，构造交易后交给小熊钱包（`window.bitshares`）签名。每一笔都要在扩展确认窗里确认。需要 owner 的操作仍由扩展要求再次输入钱包密码。

未安装扩展时，可以按网址里的账户只读查看。主网和测试网都支持，并跟随扩展当前网络。

## 本地

根目录 `package.json` 不增加脚本。在仓库根目录执行：

```bash
npm ci
npx vite --config apps/manage/vite.config.ts
# http://127.0.0.1:5210/manage/

node scripts/build-manage.mjs
# 产物在 apps/manage/dist
```

部署到 `/manage/` 时设置 `MANAGE_BASE=/manage/`。

## 第一版范围

- 总览：余额，以及智能币、流动池、借贷、挂单摘要
- 稳定币：借款、还款、增加抵押、减少抵押、目标抵押率、竞价抵押、清算
- 流动池：注资、撤资、创建流动池
- 资产发行：创建资产、创建智能资产，以及参数、发行、销毁、手续费池、喂价、转让发行人
- 闪电贷：借款并还款，以及资金池的创建、修改、删除
- 账户权限：active、owner、阈值、备注密钥，以及销毁、放弃、转移权限、更新公钥

借贷操作、哈希时间锁和治理留到第二期。
