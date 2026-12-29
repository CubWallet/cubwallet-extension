/** In-extension getting-started guide for end users (developer docs for window.bitshares live in docs/). */
import React from 'react';
import { useT } from './prefs';
import { MenuRow, PageHeader, Icon } from './kit';
import type { Nav } from './nav';

const ISSUES_URL = 'https://github.com/CubWallet/cubwallet-extension/issues';

export function HelpScreen({ nav }: { nav: Nav }) {
  const t = useT();
  return (
    <div className="screen help-page" data-testid="help-page">
      <PageHeader title={t('帮助 / 入门说明', 'Help / getting started')} onBack={nav.back} />
      <div className="screen-body">
        <p className="muted small">{t(
          '小熊钱包是 BitShares 浏览器钱包。私钥加密保存在本机,只在扩展后台解密使用。',
          'CubWallet is a BitShares browser wallet. Keys are encrypted on this device and only decrypted inside the extension background.')}</p>

        <section data-testid="help-account">
          <h2>{t('1. 创建或导入账户', '1. Create or import an account')}</h2>
          <ul>
            <li>{t('BitShares 的账户名就是收款地址,新账户需要先通过现有创建账户流程在链上注册。', 'On BitShares the account name is your address; a new account is registered on chain through the existing create-account flow.')}</li>
            <li>{t('新建钱包会先备份一份种子助记词(默认 12 词,也可选 24 词),再用它创建账户 #0。之后添加账户默认继续用这份种子。', 'A new wallet first backs up one seed phrase (12 words by default, or 24). Account #0 is created from that seed. Later accounts use the same seed by default.')}</li>
            <li>{t('旧的创建方式仍可用:每个账户单独生成一份 12 词备份短语,恢复时必须同时提供账户名。', 'The older create flow is still available: each account gets its own 12-word backup phrase, and restore needs the account name as well.')}</li>
            <li>{t('导入:添加账户 → 导入现有账户,可用「账户名 + 密码或 12 词」、助记词 / 脑密钥、私钥,或只看不签的观察账户。', 'Import: Add account → Import existing, with "account name + password or 12 words", a mnemonic / brain key, a private key, or watch-only.')}</li>
          </ul>
        </section>

        <section data-testid="help-backup">
          <h2>{t('2. 保存种子助记词或账户备份短语', '2. Save the seed phrase or the account backup phrase')}</h2>
          <ul>
            <li>{t('种子助记词只需备份一次,可以恢复由它派生的全部账户。不要截图、不要发给任何人,小熊钱包不会向你索要。', 'Back up the seed phrase once. It restores every account derived from it. No screenshots, never send it to anyone; CubWallet will never ask for it.')}</li>
            <li>{t('若使用旧的创建方式,把 12 个单词按顺序抄在纸上。账户名 + 这 12 个单词才能恢复该账户。这不是种子助记词。', 'If you used the older create flow, write those 12 words down in order. The account name plus those 12 words restore that account. They are not a seed phrase.')}</li>
            <li>{t('钱包密码只保护本机这份副本,忘记后无法找回;种子助记词、备份短语或私钥才能恢复账户。', 'The wallet password only protects the copy on this device and cannot be recovered. The seed phrase, backup phrase, or private keys restore the account.')}</li>
          </ul>
        </section>

        <section data-testid="help-receive">
          <h2>{t('3. 接收(收款)', '3. Receive')}</h2>
          <ul>
            <li>{t('首页点「接收」,把账户名或二维码发给对方。对方转账到你的账户名即可。', 'Tap Receive on the home screen and share your account name or QR code. The sender pays to your account name.')}</li>
          </ul>
        </section>

        <section data-testid="help-send">
          <h2>{t('4. 发送', '4. Send')}</h2>
          <ul>
            <li>{t('首页点「发送」,输入收款账户名、选择资产和数量,可加备注(会加密)。', 'Tap Send, enter the recipient account name, pick the asset and amount, and add an optional memo (encrypted).')}</li>
            <li>{t('确认页会显示收款账户和手续费。转账不可撤回,请核对账户名每一个字符。', 'The confirmation shows the recipient and the fee. Transfers cannot be reversed, so check every character of the name.')}</li>
          </ul>
        </section>

        <section data-testid="help-swap">
          <h2>{t('5. 兑换', '5. Swap')}</h2>
          <ul>
            <li>{t('首页或底栏点「兑换」:选择卖出和买入的资产,钱包通过链上流动池兑换,并显示预估数量。', 'Tap Swap on the home screen or tab bar: pick what to sell and what to buy; the wallet swaps through on-chain liquidity pools and shows an estimate.')}</li>
            <li>{t('注意「最低接收」和滑点;与已验证资产名字相近的资产会有提示。', 'Check "Minimum received" and the slippage; assets that look like a verified one are flagged.')}</li>
            <li>{t('「限价」可创建限价单,默认卖出 BTS、买入 USD,快捷选项有市价、+1%、+5%、+10%。有效期默认永久,也可改成天数,并可选择不设止盈、一次性止盈或循环止盈。成交后可在“我的挂单”里改单、撤单或全撤。', 'Limit can place a limit order. The default pair sells BTS for USD. Shortcuts are Market, +1%, +5% and +10%. Expiry defaults to never and can be changed to a number of days, with no take profit, a one-time take profit, or a repeating take profit. Open orders can be updated, cancelled, or cancelled all at once from My open orders.')}</li>
          </ul>
        </section>

        <section data-testid="help-lock">
          <h2>{t('6. 锁定钱包', '6. Lock the wallet')}</h2>
          <ul>
            <li>{t('菜单 → 锁定，可以立即锁定。无操作一段时间后也会自动锁定，时长在「设置 → 安全与密码」里修改。', 'Menu → Lock locks the wallet immediately. It also locks after a period of inactivity; change the timeout in Settings → Security and password.')}</li>
            <li>{t('电脑锁屏或退出浏览器时会立即锁定。', 'It locks immediately when the screen locks or you quit the browser.')}</li>
          </ul>
        </section>

        <section data-testid="help-later">
          <h2>{t('7. 以后查看备份短语或导出私钥', '7. View the backup phrase or export keys later')}</h2>
          <ul>
            <li>{t('设置 → 安全与密码 → 备份种子助记词,或在账户管理页点「备份种子」。每次都要重新输入钱包密码并确认风险。', 'Settings → Security and password → Back up the seed phrase, or tap Back up seed on the account management page. The wallet password and a risk confirmation are required every time.')}</li>
            <li>{t('设置 → 安全与密码 → 导出私钥 / 查看备份短语,或在账户列表的「⋯ → 账户详情」里。每次都要重新输入钱包密码。', 'Settings → Security and password → Export private keys / view backup phrase, or "⋯ → Details" in the account list. The wallet password is asked every time.')}</li>
            <li>{t('备份短语只对本次更新后创建、或用账户名 + 12 词导入(并填写了钱包密码)的账户保存。更早的账户和用私钥 / 脑密钥导入的账户没有保存短语,但仍然可以导出私钥。', 'Backup phrases are saved only for accounts created, or imported with account name + 12 words (with the wallet password filled in), after this update. Older accounts and accounts imported with a private key / brain key have no saved phrase, but their private keys can still be exported.')}</li>
          </ul>
        </section>

        <section data-testid="help-defi">
          <h2>{t('8. 去中心化金融(底栏)', '8. DeFi (tab bar)')}</h2>
          <ul>
            <li>{t('日常的发送、兑换和收款在首页;更多链上功能在底栏「去中心化金融」,每一步都会先显示确认页。', 'Everyday send, swap and receive are on the home screen; more on-chain features are in the DeFi tab, and every action shows a confirmation first.')}</li>
            <li>{t('智能币:用 BTS 抵押借入 CNY/USD 等智能币,还款、调整抵押,或在全局清算后竞价。', 'Smartcoins: borrow MPAs such as CNY/USD against BTS, repay, adjust collateral, or bid after a global settlement.')}</li>
            <li>{t('流动池注资 / 撤资:向流动池注入或赎回份额,显示池内储备和预估数量。', 'Pool deposit / withdraw: deposit into or withdraw from a liquidity pool; reserves and estimated amounts are shown.')}</li>
            <li>{t('限价挂单请到「兑换 → 限价」。成交通知仍可打开已有挂单,进行查看、改单、撤单或全撤。', 'Place limit orders from Swap → Limit. Fill notifications can still open an existing order so you can review, update, cancel, or cancel all.')}</li>
            <li>{t('锁仓 (投票票):将资产锁定为投票票,可选 180/360/720 天或永久,锁得越久投票权重越高。', 'Lock (voting ticket): lock assets as a voting ticket for 180/360/720 days or forever; longer locks carry more voting weight.')}</li>
            <li>{t('投票:设置投票代理,或为见证人、理事会和预算项目投票。已有的预算项目票会列出来。只需 active 密钥,保留其它账户选项。', 'Voting: set a voting proxy, or vote for witnesses, committee and workers. Existing worker votes are listed. Only the active key is needed; other account options are preserved.')}</li>
            <li>{t('借贷:浏览报价、创建或修改自己的报价、选择抵押借入,以及还款和自动还款。节点若没有对应接口,页面会提示而不是报错中断。', 'Credit: browse offers, create or edit your own, borrow against a collateral the offer accepts, and repay or set auto-repay. If the node lacks the API, the page says so instead of failing.')}</li>
            <li>{t('锁仓余额:查看类型、总额和现在可提取的数量,并提取。首页在可提取大于 0 时给出入口。', 'Vesting balances: see the kind, total and what you can withdraw now, then withdraw. Home shows an entry when something is withdrawable.')}</li>
            <li>{t('哈希时间锁:创建、查看、凭原像兑付或延长。本地生成的原像只在页面上显示一次,创建交易不会带上它。', 'Hash time locks: create, list, redeem with a preimage, or extend. A preimage generated locally is shown once and is not included in the create transaction.')}</li>
            <li>{t('见证人:把当前账户创建为见证人,或修改已有见证人的网址和出块签名公钥。公钥从见证人节点复制。只需 active 密钥。', 'Witness: create this account as a witness, or change an existing witness URL and block-signing public key. Copy the key from the witness node. Only the active key is needed.')}</li>
            <li>{t('提案 / 多签:发起转账或权限修改提案,查看并批准、撤销或删除与你相关的提案。', 'Proposals / multi-sig: propose a transfer or permission change; review, approve, revoke or delete proposals that involve you.')}</li>
            <li>{t('账户权限:查看和修改 active / owner 权限、多签阈值与备注密钥,支持在钱包内轮换密钥。', 'Account permissions: view and edit active / owner authorities, multi-sig thresholds and the memo key; rotate keys inside the wallet.')}</li>
            <li>{t('同一页底部可以销毁账户、放弃账户、把权限转给另一个账户,或用新的助记词 / 私钥更新 owner、active 和备注密钥。这些都是高风险操作。', 'At the bottom of the same page you can destroy the account, abandon it, transfer authority to another account, or replace owner, active and memo with a new phrase or private key. These are high-risk actions.')}</li>
            <li>{t('升级终身会员:支付一次性会费,永久生效。自己支付的链上手续费可返还 80%;邀请或推荐的用户产生手续费时,你也可以获得推荐返现,并可作为链上注册人。', 'Upgrade to lifetime member: pay a one-time fee that stays in effect. 80% of the chain fees you pay comes back, and users you invite or refer can earn you referral cashback. You can also act as an on-chain registrar.')}</li>
            <li>{t('闪电贷:创建或管理资金池;借款时钱包会在同一笔交易中自动加入还款。流动池、投票票和闪电贷资金池可以从列表里选,也可以手动填 ID。', 'Flash loan: create or manage a fund; a borrow always includes the matching repay in the same transaction. Pools, tickets and flash-loan funds can be picked from a list, or entered as an id.')}</li>
            <li>{t('解锁后,有备注密钥时会在历史记录列表里显示解密后的备注,解密内容不会被保存。', 'While unlocked, memos are decrypted in the history list when the memo key is available; the plaintext is not stored.')}</li>
          </ul>
        </section>
      </div>
      <div className="screen-body flush">
        <MenuRow icon="info" label={t('问题反馈 / GitHub', 'Report an issue / GitHub')} testid="help-issues" right={<Icon name="external" size={14} />} onClick={() => window.open(ISSUES_URL, '_blank', 'noopener')} />
      </div>
    </div>
  );
}
