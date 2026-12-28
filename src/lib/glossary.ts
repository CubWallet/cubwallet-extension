/** Bilingual explanations for BitShares terms shown on manage and wallet screens. */
export type Gloss = { zh: string; en: string };

export const GLOSSARY = {
  smartcoin: {
    zh: '用抵押资产借入 USD、EUR、CNY 或其他链上智能币。当喂价下降到强平触发价时，系统将会自动出售您的抵押资产用于归还借款。锁定借款金额时，抵押率会随抵押物数量变化；锁定抵押率时，借款金额会随抵押物数量变化。',
    en: 'Borrow USD, EUR, CNY or another smartcoin against collateral. When the feed falls to the call price, the system sells your collateral to repay the debt. Locking the borrow amount lets the ratio follow collateral; locking the ratio lets the borrow amount follow collateral.',
  },
  feed: {
    zh: '喂价是见证人或喂价人定期发布的抵押品与智能币参考汇率，用来判断抵押率、强平和强制清算兑付。页面上的喂价表示 1 单位抵押资产可兑换多少智能币。',
    en: 'The price feed is the collateral-to-smartcoin rate published by witnesses or feed producers. It is used for the collateral ratio, margin calls, and force settlement. The page shows how many smartcoin units one collateral unit is worth.',
  },
  callPrice: {
    zh: '强平价格是仓位抵押率降到维持质押率时对应的喂价。喂价跌到或低于这个价格时，系统会出售抵押资产来偿还债务。',
    en: 'The call price is the feed at which the position reaches the maintenance collateral ratio. If the feed falls to or below it, the chain sells collateral to repay the debt.',
  },
  icr: {
    zh: '初始质押率（ICR，页面上也写作初始抵押率）是新建或加仓借出智能币时必须达到的最低抵押比例，通常高于维持质押率，用来预留安全缓冲。没有单独设置时，页面显示维持质押率。',
    en: 'The initial collateral ratio (ICR) is the minimum collateral percent required to open or increase a smartcoin loan. It is usually higher than the maintenance ratio to leave a safety buffer. If unset, the maintenance ratio is shown.',
  },
  mcr: {
    zh: '维持质押率（MCR，页面上也写作维持抵押率）是仓位必须保持的最低抵押比例。抵押率低于此值时会触发强平，系统出售抵押资产偿还债务。',
    en: 'The maintenance collateral ratio (MCR) is the lowest collateral percent a position may keep. Falling below it triggers a margin call that sells collateral to repay the debt.',
  },
  tcr: {
    zh: '目标质押率用于链上自动调整债仓，使抵押率靠近该目标。滑到最左侧表示不设置。目标值不能低于维持质押率。',
    en: 'The target collateral ratio lets the chain adjust the debt position toward that ratio. The leftmost slider value leaves it unset. The target cannot be below the maintenance ratio.',
  },
  collateralRatio: {
    zh: '抵押率是抵押品按喂价折算后相对债务的百分比。数值越高，离强平越远。',
    en: 'The collateral ratio is collateral valued at the feed, divided by the debt. A higher ratio is farther from a margin call.',
  },
  collateral: {
    zh: '抵押品是为借出智能币而锁定的背书资产，常见为 BTS。增加抵押或减少债务都会提高抵押率。',
    en: 'Collateral is the backing asset locked to borrow a smartcoin, often BTS. Adding collateral or reducing debt raises the collateral ratio.',
  },
  forceSettle: {
    zh: '强制清算是智能币持有人发起的操作：按喂价扣除清算偏移后，在清算延迟结束后把智能币兑换为抵押品。只有智能币支持，普通用户发行资产不能这样清算。',
    en: 'Force settlement is started by a smartcoin holder. After the settlement delay, the smartcoins convert to collateral at the feed minus the settlement offset. Only smartcoins support this; a user-issued asset cannot be settled this way.',
  },
  forceSettleDelay: {
    zh: '强制清算延迟是提交清算后需要等待的时间。到期时按当时喂价和清算偏移兑付抵押品。',
    en: 'The force-settlement delay is the wait after a holder submits settlement. At expiry, collateral is paid using the feed and offset at that time.',
  },
  forceSettleOffset: {
    zh: '强制清算偏移会从喂价中扣除一部分，作为清算保护。10000 表示 100%。偏移越大，持有人拿回的抵押品越少。',
    en: 'The force-settlement offset is subtracted from the feed as protection. 10000 means 100%. A larger offset returns less collateral to the holder.',
  },
  forceSettleVolume: {
    zh: '最大强制清算比例限制每个喂价周期内可清算的智能币数量。10000 表示 100%。超出部分需要等到下一期。',
    en: 'Maximum force-settlement volume caps how much of the smartcoin can be settled in one feed period. 10000 means 100%. The rest waits for the next period.',
  },
  globalSettle: {
    zh: '全局清算（黑天鹅保护）会关闭该智能币的全部债仓，之后不能再开新仓。持有人仍可把剩余智能币兑成抵押品，空头可竞拍抵押物。此操作不可恢复。',
    en: 'Global settlement (black-swan protection) closes every debt position of the smartcoin and blocks new loans. Holders can still settle remaining smartcoins, and shorts can bid collateral. It cannot be undone.',
  },
  bidCollateral: {
    zh: '全局清算后，任何人都可以用智能币竞拍结算基金里的抵押品。出价覆盖的债务越多、追加的抵押越少，越容易成交。',
    en: 'After global settlement, anyone can bid smartcoins for collateral in the settlement fund. Covering more debt with less extra collateral is more likely to fill.',
  },
  mssr: {
    zh: '最大挤压比例（MSSR）限制强平时一次最多吃掉多少卖单深度，避免一次强平把价格砸得过低。',
    en: 'The maximum short-squeeze ratio (MSSR) limits how far a margin call may walk the order book, so one call cannot crash the price too far.',
  },
  feedLifetime: {
    zh: '喂价有效期是一条喂价保持有效的秒数。过期后链上可能无法计算抵押率，债仓操作会变得不安全。',
    en: 'Feed lifetime is how many seconds a published feed stays valid. After it expires the chain may be unable to compute collateral ratios, and debt operations become unsafe.',
  },
  minFeeds: {
    zh: '最少喂价数是形成有效喂价所需的喂价人数量。喂价人不足时，喂价可能无效。',
    en: 'Minimum feeds is how many feed producers must publish before the feed is valid. Too few producers can leave the feed invalid.',
  },
  feedProducers: {
    zh: '喂价人是被授权发布该智能币喂价的账户。只有名单中的账户可以提交喂价。',
    en: 'Feed producers are the accounts allowed to publish this smartcoin’s price feed. Only listed accounts can submit a feed.',
  },
  backing: {
    zh: '抵押品 / 背书资产是智能币借款时锁定的资产。喂价和强平都按该资产计价。',
    en: 'The backing asset is the collateral locked when borrowing a smartcoin. The feed and margin calls are priced in this asset.',
  },
  ltm: {
    zh: '终身会员是一次性链上升级，永久生效。自己支付的链上手续费可返还 80%（先进入锁仓余额再按归属期释放）。你邀请或推荐的用户产生手续费时，你可作为推荐人获得对应比例的推荐返现，也可以作为链上注册人。终身会员还可以注册见证人、发行部分资产。',
    en: 'Lifetime membership is a one-time on-chain upgrade that stays in effect. 80% of the chain fees you pay comes back to you, first as a vesting balance that unlocks over the cashback period. When users you invited or referred pay fees, you can earn the matching referral cashback, and you can act as an on-chain registrar. Lifetime members can also register as a witness and create some assets.',
  },
  ltmAlready: {
    zh: '该账户已经是终身会员。自己支付的链上手续费可返还 80%；推荐的用户产生手续费时，你也可以获得推荐返现。',
    en: 'This account is already a lifetime member. 80% of the chain fees it pays comes back, and referred users’ fees can also earn referral cashback.',
  },
  ltmUpgrade: {
    zh: '升级为终身会员需支付一次性会费，之后不必再缴年费，并且永久生效。升级后自己支付的链上手续费可返还 80%；邀请或推荐的用户产生手续费时，你也可以获得推荐返现，并可作为链上注册人。',
    en: 'Upgrading to a lifetime member pays a one-time fee, with no annual fee afterwards, and stays in effect. After upgrading, 80% of the chain fees you pay comes back. Users you invite or refer can also earn you referral cashback, and you can act as an on-chain registrar.',
  },
  activeAuth: {
    zh: '资金权限（active）决定谁可以动用该账户的资金，用于转账、交易和日常操作。成员权重之和达到阈值即可签名；阈值大于 1 时通常是多签。',
    en: 'Active authority decides who can spend this account’s funds for transfers, trades, and daily operations. Signatures count when member weights reach the threshold. A threshold above 1 is usually multi-sig.',
  },
  ownerAuth: {
    zh: '账户权限（owner）是最高权限，可以覆盖全部密钥并更改任何账户设置，包括资金权限和备注密钥。修改它需要 owner 签名。',
    en: 'Owner authority is the top permission. It can overwrite every key and change any account setting, including active authority and the memo key. Changing it needs an owner signature.',
  },
  memoKey: {
    zh: '备注公钥用于加密和解密转账备注，不影响资金控制。解密备注需要对应的备注私钥。可以把没有花费权限的备注密钥交给第三方做只读查看。',
    en: 'The memo public key encrypts and decrypts transfer memos and does not control funds. Decoding a memo needs the matching private key. A memo-only key can be given to a third party for read-only access.',
  },
  weight: {
    zh: '权重是该成员在这项权限里的票数。签名时把已签名成员的权重加总，达到阈值才算通过。',
    en: 'Weight is a member’s vote count in this authority. Signed members’ weights are added; the action passes only when the total reaches the threshold.',
  },
  threshold: {
    zh: '阈值是这项权限要通过所需的最小权重合计。例如阈值 2、两个成员各权重 1，就需要两人都签名。',
    en: 'The threshold is the minimum total weight this authority needs. For example, a threshold of 2 with two members of weight 1 needs both signatures.',
  },
  customAuth: {
    zh: '自定义权限允许指定账户在有效期内执行某一种操作。创建和修改需要 owner 权限。操作类型创建后不能更改。',
    en: 'A custom authority lets a chosen account perform one operation during a time window. Create and update need owner authority. The operation type cannot be changed later.',
  },
  accountWhitelist: {
    zh: '账户白名单是账户级名单，用来配合资产的白名单标志。被列入白名单的账户才能持有或交易受限制的资产。',
    en: 'The account whitelist is an account-level listing used with an asset’s whitelist flag. Only listed accounts can hold or trade a restricted asset.',
  },
  destroyAccount: {
    zh: '销毁账户会把权限交给无人能满足的空账户，账户被永久锁死。请先转出需要保留的资产。',
    en: 'Destroying an account hands its authorities to an account nobody can satisfy, locking it permanently. Transfer out any funds you want to keep first.',
  },
  abandonAccount: {
    zh: '放弃账户会把权限交给临时账户，之后仍可能被重新接管。请先确认你真的不再需要这个账户。',
    en: 'Abandoning an account hands its authorities to the temporary account, which might later be taken over. Confirm you no longer need this account.',
  },
  feePool: {
    zh: '手续费池是发行人事先存入的核心资产（BTS），用来替持有人支付该资产相关操作的网络手续费。池子空了以后，用户需要自己用 BTS 付费。',
    en: 'The fee pool is core asset (BTS) the issuer deposits so holders can pay network fees for this asset. When the pool is empty, users pay fees in BTS themselves.',
  },
  marketFee: {
    zh: '市场手续费是该资产在市场上成交时，发行人按成交额收取的比例费用。最大市场手续费限制单笔最多收取多少。',
    en: 'The market fee is the percent the issuer takes from trades of this asset. The maximum market fee caps how much one trade can charge.',
  },
  precision: {
    zh: '精度是该资产小数点后的位数。精度为 5 时，1.00000 表示 1 个完整单位。创建后不能修改。',
    en: 'Precision is how many decimal places the asset uses. Precision 5 means 1.00000 is one whole unit. It cannot be changed after creation.',
  },
  maxSupply: {
    zh: '最大供应量是该资产允许存在的上限。发行人增发后，当前供应量不能超过这个上限。',
    en: 'Max supply is the ceiling on how many units of the asset may exist. Issuing more cannot push current supply above this cap.',
  },
  issuerPerms: {
    zh: '发行人权限决定以后还能改哪些标志。权限一旦取消就不能再打开。标志是当前是否真正启用该限制。',
    en: 'Issuer permissions decide which flags can still be changed later. A removed permission cannot be turned back on. Flags are whether the restriction is enabled now.',
  },
  overrideTransfer: {
    zh: '强制转移允许发行人把他人持有的该资产转到指定账户，需要开启发行人覆盖权限。此操作会改变他人余额。',
    en: 'Override transfer lets the issuer move this asset from someone else’s account. It needs override authority and changes another account’s balance.',
  },
  burn: {
    zh: '销毁会减少该资产的当前供应量，且不可恢复。智能币不能用销毁取回抵押，请到智能币页做强制清算。',
    en: 'Burn reduces current supply and cannot be undone. A smartcoin cannot be burned to recover collateral; use force settlement on the smartcoin page.',
  },
  blackhole: {
    zh: '转入黑洞是转到无人能花费的账户的普通转账，供应量不变，资产无法取回。若转的是智能币，对应债务不会因此减少。',
    en: 'Sending to the black hole is a normal transfer to an account nobody can spend from. Supply stays the same and the tokens cannot be recovered. Smartcoin debt is not reduced.',
  },
  votingProxy: {
    zh: '投票代理会把本账户的见证人、理事会和预算项目投票交给另一个账户。代理生效期间，本账户自己勾选的投票不计入链上结果。',
    en: 'A voting proxy gives this account’s witness, committee, and worker votes to another account. While it is active, votes checked here are not counted on chain.',
  },
  votingPower: {
    zh: '投票权按账户持有的 BTS 计算，包括可用余额、挂单中的 BTS 和锁仓票。锁仓票通常有更高的投票权重。',
    en: 'Voting power is counted from BTS held by the account, including available balance, BTS in orders, and lock tickets. Lock tickets usually carry extra voting weight.',
  },
  witness: {
    zh: '见证人负责出块并维护网络。投票给见证人会影响谁能进入活跃见证人名单。创建见证人需要终身会员。',
    en: 'Witnesses produce blocks and keep the network running. Witness votes decide who is in the active set. Creating a witness requires lifetime membership.',
  },
  committee: {
    zh: '理事会成员可以提议修改链上手续费、区块大小等全局参数。理事会提案需要足够票数才会生效。',
    en: 'Committee members can propose changes to chain fees, block size, and other global parameters. A committee proposal takes effect only with enough votes.',
  },
  workers: {
    zh: '预算项目是从链上工人预算领取报酬的提案。投票决定哪些项目获得拨款。锁仓发放会把日薪先放入锁仓余额。',
    en: 'Workers are paid from the on-chain worker budget. Votes decide which projects receive funds. Vesting pay is placed in a vesting balance first.',
  },
  lockTickets: {
    zh: '锁仓票把 BTS 锁定一段时间或永久锁定，用来提高投票权或获得其他链上权益。提前改回活期需要等待解锁期；永久锁定无法再解锁。',
    en: 'A lock ticket locks BTS for a period or forever, usually to raise voting power or gain other chain benefits. Changing back to liquid requires a waiting period. A forever lock cannot be unlocked.',
  },
  proposalLifetime: {
    zh: '提案有效期是提案保持可批准的时间。到期后未执行的提案会失效。有效期不能超过链上允许的最长天数。',
    en: 'Proposal lifetime is how long the proposal stays open for approval. An unexecuted proposal expires afterwards. Lifetime cannot exceed the chain maximum.',
  },
  reviewPeriod: {
    zh: '提案审核期是到期前的一段时间。进入审核期后不能再新增批准，提案在到期时按已有批准执行。修改权限默认审核 1 小时；涉及理事会账户时不得短于链上规定。',
    en: 'The review period is the window before expiration. No new approvals can be added then, and the proposal executes at expiry with the approvals it already has. Permission changes default to 1 hour. Committee accounts cannot use a shorter period than the chain requires.',
  },
  creditFee: {
    zh: '借贷费率按还款金额一次性收取。页面按百分比填写，例如 1 表示 1%。费率过高时借款成本会明显上升。',
    en: 'The credit fee is charged once on the repaid amount. Enter a percent, for example 1 means 1%. A high fee raises the cost of borrowing.',
  },
  creditCollateral: {
    zh: '可接受抵押是出借人愿意收下的抵押资产，以及每借出 1 单位需要锁定多少抵押。抵押不足时不能成交。',
    en: 'Acceptable collateral is the asset a lender will take, and how much of it must be locked per unit borrowed. A deal cannot fill without enough collateral.',
  },
  autoRepay: {
    zh: '自动还款决定合约到期或条件满足时，是否用账户余额自动偿还。可随时在合约行内修改。',
    en: 'Auto-repay decides whether the deal is repaid automatically from the account balance when it is due or a condition is met. You can change it on the deal row.',
  },
  creditDuration: {
    zh: '最长期限是这笔报价允许的最长借款时间。到期后借款人需要还款，否则可能按合约规则处理抵押。',
    en: 'Max duration is the longest loan this offer allows. The borrower must repay by then, or the collateral may be handled under the deal rules.',
  },
  flashLoan: {
    zh: '闪电贷从资金池借出资产，并必须在同一笔交易里连本带息还回。如果还款失败，整笔交易失败，不会留下未还的债。',
    en: 'A flash loan borrows from a fund and must repay principal plus fee in the same transaction. If repay fails, the whole transaction fails and no loan is left outstanding.',
  },
  flashFee: {
    zh: '闪电贷费率按借款数量计算，页面按百分比填写。例如 0.01 表示 0.01%，1 表示 1%。',
    en: 'The flash-loan fee is charged on the borrowed amount. Enter a percent: 0.01 means 0.01%, and 1 means 1%.',
  },
  poolV2: {
    zh: 'V2 是全区间兑换池，注资时两种资产按当前储备比例同时存入。撤资会按份额退回两种资产，并可能收取撤出费。',
    en: 'V2 is a full-range swap pool. A deposit adds both assets in the current reserve ratio. Withdraw returns both assets for the shares and may charge a withdrawal fee.',
  },
  poolV3: {
    zh: 'V3 用网格仓位覆盖自定义价格区间。价格落在区间内时双边做市；价格离开区间后可能只剩单边资产。',
    en: 'V3 uses a grid position to cover a custom price band. Inside the band it quotes both sides; outside the band the position may hold only one asset.',
  },
  poolTvl: {
    zh: 'TVL 是池内两种资产按当前估值折算的总锁仓。优先用基准资产与储备比例估值；盘口价失真时按基准侧 50/50 估算。',
    en: 'TVL is the two pool reserves valued at current prices. Anchor assets and reserve ratios are preferred; distorted tickers fall back to 50/50 from the trusted side.',
  },
  poolVolume: {
    zh: '24h 成交量是过去 24 小时该池链上兑换成交量，按当前估值折算。',
    en: '24h volume is the last 24 hours of on-chain swap volume in this pool, valued at current prices.',
  },
  poolApr: {
    zh: '估算 APR 根据过去 24 小时链上池内兑换手续费年化估算，不是保证收益。',
    en: 'Estimated APR is annualized from the last 24 hours of on-chain pool swap fees. It is not a guaranteed return.',
  },
  limitOrder: {
    zh: '限价单不一定在价格到达时立即成交。挂单会冻结资产，直到成交、取消或过期。网格策略单可跳到自定义区间仓位。',
    en: 'A limit order may not fill as soon as the price is reached. Funds stay locked until the order fills, is cancelled, or expires. Grid strategy orders can open the custom-range position.',
  },
  vesting: {
    zh: '锁仓余额按链上策略分期释放，包括手续费返还、见证人报酬和预算项目锁仓发放。可提取数量按当前链上时间计算。',
    en: 'A vesting balance unlocks over time under a chain policy, including fee cashback, witness pay, and worker vesting. The withdrawable amount uses current chain time.',
  },
  htlc: {
    zh: '哈希时间锁把资产锁给收款人，对方必须在到期前提交正确原像才能领取。逾期后付款人可以取回。原像只应交给约定的收款人。',
    en: 'A hash time lock locks funds for a recipient, who must reveal the matching preimage before expiry. After expiry the sender can reclaim them. Share the preimage only with the intended recipient.',
  },
  htlcPreimage: {
    zh: '原像是解开哈希时间锁的秘密。创建时链上只保存哈希；本地生成的原像只显示一次，请自行妥善保存。',
    en: 'The preimage is the secret that unlocks a hash time lock. The chain stores only the hash. A locally generated preimage is shown once, so save it yourself.',
  },
  safeWeight: {
    zh: '多签账户要达到权限阈值才能广播。页面会显示当前已收集签名的权重合计，以及还差多少。',
    en: 'A multi-sig account can broadcast only after collected signatures reach the authority threshold. The page shows the current weight and whether it is enough.',
  },
  safeExpiry: {
    zh: '交易过期后不能再补签或广播，需要重新构造。小熊钱包不能签署距链头超过 1 小时的交易。',
    en: 'An expired transaction cannot be co-signed or broadcast and must be rebuilt. CubWallet cannot sign a transaction that expires more than 1 hour after the head block.',
  },
  safeMemo: {
    zh: '备注要用付款账户的备注密钥加密。页面拿不到私钥，填写备注前需要先连接小熊钱包。',
    en: 'A memo is encrypted with the paying account’s memo key. This page never holds private keys, so connect CubWallet before adding a memo.',
  },
  coreRate: {
    zh: '核心汇率用来把该资产的手续费换算成 BTS。它不决定市场上的成交价格。',
    en: 'The core exchange rate converts this asset’s fees into BTS. It does not set the market trade price.',
  },
  assetWhitelist: {
    zh: '资产白名单列出允许持有或交易该资产的账户。开启白名单标志后，不在名单中的账户会受限制。',
    en: 'The asset whitelist lists accounts allowed to hold or trade this asset. With the whitelist flag on, accounts not listed are restricted.',
  },
  flagMarketFee: {
    zh: '开启后，该资产在市场上成交时发行人可以按比例收取市场手续费。',
    en: 'When enabled, the issuer can take a percent market fee from trades of this asset.',
  },
  flagWhitelist: {
    zh: '开启后，只有白名单中的账户可以持有或交易该资产。',
    en: 'When enabled, only whitelisted accounts can hold or trade this asset.',
  },
  flagOverride: {
    zh: '开启后，发行人可以把他人持有的该资产强制转到指定账户。',
    en: 'When enabled, the issuer can force-move this asset out of someone else’s account.',
  },
  flagTransferRestricted: {
    zh: '开启后，该资产只能转给发行人或从发行人转出，普通持有人之间不能互转。',
    en: 'When enabled, the asset can only move to or from the issuer. Holders cannot transfer it to each other.',
  },
  flagDisableForceSettle: {
    zh: '开启后，持有人不能再对该智能币发起强制清算。',
    en: 'When enabled, holders can no longer force-settle this smartcoin.',
  },
  flagGlobalSettle: {
    zh: '允许发行人发起全局清算。全局清算会关闭全部债仓，且不可恢复。',
    en: 'Allows the issuer to start global settlement. Global settlement closes every debt position and cannot be undone.',
  },
  flagDisableConfidential: {
    zh: '开启后，该资产不能做机密转账。当前多数钱包本来就不提供机密转账。',
    en: 'When enabled, this asset cannot be sent confidentially. Most wallets already omit confidential transfers.',
  },
  flagWitnessFed: {
    zh: '开启后，由活跃见证人发布该智能币的喂价，而不是发行人指定的喂价人。',
    en: 'When enabled, active witnesses publish this smartcoin’s feed instead of issuer-chosen feed producers.',
  },
  flagCommitteeFed: {
    zh: '开启后，由理事会成员发布该智能币的喂价。',
    en: 'When enabled, committee members publish this smartcoin’s feed.',
  },
} as const satisfies Record<string, Gloss>;

export type GlossKey = keyof typeof GLOSSARY;

export function gloss(t: (zh: string, en: string) => string, key: GlossKey): string {
  const row = GLOSSARY[key];
  return t(row.zh, row.en);
}

export const FLAG_GLOSS: Record<number, GlossKey> = {
  0x01: 'flagMarketFee',
  0x02: 'flagWhitelist',
  0x04: 'flagOverride',
  0x08: 'flagTransferRestricted',
  0x10: 'flagDisableForceSettle',
  0x20: 'flagGlobalSettle',
  0x40: 'flagDisableConfidential',
  0x80: 'flagWitnessFed',
  0x100: 'flagCommitteeFed',
};

export function flagGloss(t: (zh: string, en: string) => string, bit: number): string {
  const key = FLAG_GLOSS[bit];
  return key ? gloss(t, key) : gloss(t, 'issuerPerms');
}
