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

        <section data-testid="help-web">
          <h2>{t('8. 网页中的链上功能', '8. On-chain features on the web')}</h2>
          <ul>
            <li>{t('发送、兑换、限价和收款仍在钱包里完成。限价挂单请到「兑换 → 限价」。成交通知仍可打开已有挂单,进行查看、改单、撤单或全撤。', 'Send, swap, limit orders and receive stay in the wallet. Place limit orders from Swap → Limit. Fill notifications can still open an existing order so you can review, update, cancel, or cancel all.')}</li>
            <li>{t('智能币、流动池、创建资产、借贷、锁仓、投票、见证人、提案、账户权限、锁仓余额和闪电贷请到管理网页完成。首页的「管理」会打开该网页。', 'Smartcoins, pools, asset creation, credit, lock tickets, voting, witnesses, proposals, account permissions, vesting balances and flash loans are done on the manage website. Manage on the home screen opens that site.')}</li>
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
