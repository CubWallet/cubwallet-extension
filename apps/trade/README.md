# CubWallet Trade

A desktop-first web app for trading on the BitShares DEX. It works with the CubWallet (小熊钱包) browser extension. The layout follows the familiar "trade site next to a wallet" pattern: token pages with charts, a buy/sell panel and a portfolio view. The default landing page is Swap (`#/swap`).

The page **never handles private keys**:
- It reads public chain data over WebSocket.
- To trade, it asks the extension (`window.bitshares`) to connect and to sign and broadcast operations.
- The wallet shows its own confirmation for every transaction and fills in the network fee.

## Features
- **Discover** (`#/`) and **Tokens** (`#/tokens`) are hidden for now. The page components, data and styles stay in the tree. `SHOW_DISCOVER` and `SHOW_TOKENS` in `src/lib/pages.ts` are `false`; set either flag to `true` to put that page back on the nav and routes. While a flag is `false`, visiting `#/` or `#/tokens` replaces the history entry with `#/swap`. The logo opens Swap. Header search still opens `#/token/SYMBOL`.
  - Discover (when shown): balance card and holdings, trending list (24h volume, sparklines), token table and top gainers, perpetuals teaser and node status.
  - Tokens (when shown): assets from the wallet's swap whitelist (`assets/whitelist.json`, the same logos), ranked by pool TVL and 7-day volume. Sortable price (USD and BTS), 24h %, 24h volume, pool TVL, 24h chart.
- **Token page** (`#/token/SYMBOL?quote=BTS`):
  - Price chart: candles or line, 1H / 1D / 1W / 1M, from `get_market_history`. Markets that only trade in pools fall back to `liquidity_pool_exchange` history.
  - Order book: click a level to switch to Limit and fill that price plus the cumulative size from the best level through the clicked one (卖3 / 买3 sums levels 1–3).
  - Recent trades.
  - 24h change and volume, pool TVL, spread.
  - Quote selector: BTS, CNY, USD, EUR. A linked `quote=HONEST.USD` falls back to the default quote (USD on the BTS page, otherwise BTS).
  - Order book refreshes every 3 seconds while the page is visible.
  - Swap pool quotes refresh every 3 seconds while the page is visible.
  - Your open orders in that market, with cancel and cancel-all.
  - The pools that contain the token.
- **Swap:**
  - Picks the best route among direct pools and BTS-bridged two-hop paths, with an exact quote using the wallet's `src/lib/swap.ts`.
  - Two-hop swaps are one atomic transaction with two `liquidity_pool_exchange` operations. The second hop sells the first hop's minimum BTS so the pair cannot fail for a few missing satoshis.
  - Slippage 0.5 / 1 / 2 % or a custom value, minimum received, price impact warnings, estimated BTS network fee.
  - Signs `liquidity_pool_exchange`.
- **Swap** (顶部导航第一项，`#/swap`):
  - Quotes and unsigned operations come from `https://swap.bitface.date` (pools, order book, multi-hop and splits). The page asks for the best receive amount; route details stay folded until opened.
  - Shows the 0.1% service fee, minimum received and network fee. Operations are checked locally before CubWallet signs. There is no transaction-JSON viewer.
  - Slippage, max hops and split routes are in the settings gear. Quotes refresh about every 12 seconds while the page is visible. An amount larger than the connected balance still shows the quote, with an insufficient-balance warning and a disabled submit button.
  - `#/swap?pay=BTS&recv=CNY` preselects the pay and receive assets. Old `#/aggregator` links redirect to `#/swap` and keep the pair. The token page links here with the current pair (pay the quote asset, receive the token). The token-page trade panel stays Swap / Limit.
  - The token picker lists `/api/assets`, with logos, names, USD value and balances. Search matches name, symbol or `1.3.x`. Assets with a balance sort first by USD value.
  - If the quote service is unavailable, timed out or rate-limited, the page shows a short bilingual error and a retry button. Swap and Limit on the token page keep working.
- **Limit orders:**
  - Defaults to the market mid price (bid/ask, else last trade, else pool price), with a 25–100 % balance shortcut. Limit and take-profit expiry default to never, and can be changed to a number of days.
  - Signs `limit_order_create`; cancelling signs `limit_order_cancel`.
- **Portfolio** (`#/portfolio`):
  - Balances with USD values and 24h change.
  - Liquidity-pool share assets (`for_liquidity_pool`) are listed in a separate 「LPTOKEN」 section. The row is named by the pool, for example `BTS/USD LPTOKEN · 1%`, with stacked pair icons, a verified or unverified tag, and a withdrawal-fee tag when the fee is not zero. Raw share symbols such as `LPTOKEN.N` and object ids stay hidden. The value is the pre-fee proportional share of the two pool assets, priced the same way as ordinary holdings, and it is included in the total. On desktop the row lists asset A, asset B, share amount, pool share, value and portfolio share in aligned columns. A non-zero withdrawal fee adds the after-fee redeemable amounts under the A and B columns. On phones the row stays a compact card with the share line and `≈ x A + y B`. Each row links to the pool detail page.
  - Receive (收款): account name and ID with copy buttons, and a locally generated QR of the account name. Shown above Transfer, including on phones (Receive is display-only).
  - Transfer (转账) on desktop: send from holdings through the wallet confirmation.
  - Small and unpriced balances are folded away.
  - Open orders with cancel and cancel-all, and a link to the account history in the block explorer.
- **Pools** (`#/pools`):
  - Native BitShares pools listed as `BTS / CNY · 0.2%` (the two assets and the taker fee). Share-asset symbols and object ids are not shown.
  - A pool is verified only when its share asset is a child of the factory parent `LPTOKEN` (`LPTOKEN.<index>`) and the share issuer is `1.2.3`. A non-zero withdrawal fee does not change verified status. The list shows verified pools by default. 「显示未核实池子」 reveals the rest with an unverified tag. A non-zero withdrawal fee is tagged 「撤资费 x%」 next to the taker fee.
  - Pool detail, deposit and withdraw. Unverified pools list the on-chain risks and require an acknowledgement before deposit. Withdraw is not blocked. Underlying-asset issuer powers are shown as separate warnings. The withdraw panel shows 「本池撤资费 x%」, the deducted amounts, and the amounts actually received.
  - A position shows share amount, pool share, and the two assets that can be redeemed. Unverified positions are tagged. A non-zero withdrawal fee is tagged the same way as the list.
  - Create pool: the form renders immediately with fallback fee tiers 0.1% / 0.3% / 1%, or the last cached config if it is less than 10 minutes old. The creation-fee line shows a skeleton until config returns. The submit button stays disabled and reads 「正在加载…」 until then. If the service is unavailable, the rest of the form stays usable and only the button and one error line say so. Pick a pair, a fee tier and the first deposit. 「高级设置」 is collapsed by default. Expanding it shows the withdrawal-fee switch, off by default (0%). Turning it on shows a percent input from 0.01% to the config maximum, with at most two decimal places, plus shortcut buttons 0.1% / 0.3% / 0.5% / 1%. If the switch is on and advanced settings are collapsed, a 「撤资费 x%」 tag stays next to the button. The maximum comes from `withdrawal_fee_max` on `GET https://p2p.bitface.date/api/lp/config`, or 10000 when that field is missing. Values above 1% show a warning. After the pair, fee and withdrawal fee are chosen, the page checks the chain for a verified pool with the same unordered pair, taker fee and withdrawal fee. If one exists, create is disabled and the page offers 「去注资」. An unverified pool with the same pair and fees does not block creation. Other fee combinations for the pair are listed and marked verified or unverified. The page reads `create_price` from config (BTS with 5 decimal places) and shows it as 「建池费约 … BTS，按链上实际手续费收取」. `POST /api/lp/prepare` sends `withdrawal_fee` in chain units (percent × 100). After prepare, the confirmation is a Chinese summary: account name, deposited amounts, initial price, fee tier, withdrawal fee, creation fee, transfer fee, 「需准备 BTS 合计」, and the share amount labeled 「LPTOKEN」. The withdrawal fee prefers `details.withdrawal_fee`. The total prefers `user_bts_total`. The fee breakdown lists each factory fee, including 「提取手续费池」, and a 「服务费」 line when the service fee is not 0. Share symbols, object ids and `details.summary` stay hidden. The unsigned transaction is signed with `bts_signActiveTransaction` (active authority, no broadcast), then sent to `POST /api/lp/submit`. Failures are mapped by the service `code`, including `invalid_withdrawal_fee` and known codes on 5xx. Network errors, timeouts and 503 without a known code show 「建池服务暂不可用」. If the pool or object ids changed, the transaction expired, or the creation fee mismatched, the page prepares a new transaction. After success it opens the new pool and shows 「刚创建，数据同步中」 until the pool is visible. The other pool pages keep working.
- **Perps** (`#/perps`): a "Coming soon" page.
- **UI language:** Chinese by default, with an English toggle (saved in `localStorage`).

## Run locally
```bash
npm ci
npm run trade:dev        # http://127.0.0.1:5180/trade/  (dev server)
npm run trade:build      # typecheck + build into apps/trade/dist
npm run trade:preview    # http://127.0.0.1:5181/trade/  (serves the build)
```
The extension injects its provider on `https://` pages and on `http://localhost` / `http://127.0.0.1`, so a local preview can connect to the wallet. Set `TRADE_BASE=/` to build for a domain root.

## Deploy
The org site repo [CubWallet/cubwallet.github.io](https://github.com/CubWallet/cubwallet.github.io) builds this app from `main` and publishes it at `https://cubwallet.github.io/trade/` (the dApp test page is at `/test-dapp/`).

## Data and limits
- Mainnet only. Node fallback order: api.bitshares.dev, api.bts.mobi, dex.iobanker.com, api.dex.trading, then the local node `ws://127.0.0.1:8090`. The Discover page can save a custom RPC, including local `ws://` or `http://` on localhost / 127.0.0.1. If that node is unreachable, the default public nodes are tried next. Discover is currently hidden, so that form is not on the live nav until `SHOW_DISCOVER` is `true`.
- USD values use the bitUSD feed (`current_feed.settlement_price`). If that feed is missing, zero, or older than `feed_lifetime_sec`, the site falls back to the bitUSD/BTS last trade, or to the bid/ask mid when there is no last trade. HONEST.USD stays a listed asset and is not a USD price source or a quote-selector option. Many BitShares markets are thin, so prices, 24h changes and charts can be sparse.
- 24h change comes from the order-book ticker. For tokens with no order-book trades it comes from the deepest BTS pool's swaps.
- Pool TVL is the token's own balance across pools, valued in BTS, which is the same method as the whitelist ranking.
