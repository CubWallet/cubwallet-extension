"""v0.16 screenshots: wallet trade entries (header button + token Trade button), wallet swap default slippage 0.5%,
trade site aligned order book / trades, chart source, default slippage, Portfolio activity (abit, watch-only).
Nothing is signed or broadcast."""
import asyncio, os, sys
sys.path.insert(0, os.path.dirname(__file__))
from shot_trade import setup, connect, ok, RESULTS, ROOT, URL
from playwright.async_api import async_playwright
W = os.path.join(ROOT, 'screenshots-docs', 'v0.16'); T = os.path.join(ROOT, 'screenshots-docs', 'trade')
os.makedirs(W, exist_ok=True)

async def shot(page, path, full=False, el=None):
    await page.wait_for_timeout(500)
    if el: await page.locator(el).first.screenshot(path=path)
    else: await page.screenshot(path=path, full_page=full)
    print('SHOT', os.path.relpath(path, ROOT), flush=True)

async def main():
    async with async_playwright() as p:
        # ---- wallet (release build, abit watch-only): trade entries ----
        ctx, ext_id = await setup(p, os.path.join(ROOT, 'dist'), smoke=False)
        pop = await ctx.new_page(); await pop.set_viewport_size({'width': 400, 'height': 640})
        await pop.goto(f'chrome-extension://{ext_id}/popup.html')
        await pop.wait_for_selector('[data-testid=trade-open]', timeout=30000)
        await pop.wait_for_selector('[data-testid=asset-row]', timeout=40000); await pop.wait_for_timeout(3000)
        await pop.hover('[data-testid=trade-open]'); await pop.wait_for_timeout(800)
        await shot(pop, f'{W}/01-header-trade-button.png')
        newp = asyncio.ensure_future(ctx.wait_for_event('page', timeout=15000))
        await pop.click('[data-testid=trade-open]')
        tp = await newp; await tp.wait_for_load_state()
        ok('wallet: header button opens CubWallet Trade home in a new tab', tp.url.startswith('https://cubwallet.github.io/trade/'), tp.url)
        await tp.close()
        await pop.locator('[data-testid=asset-row][data-asset="1.3.0"]').first.click()
        await pop.wait_for_selector('[data-testid=asset-trade]', timeout=20000); await pop.wait_for_timeout(1500)
        await shot(pop, f'{W}/02-asset-detail-trade-button.png')
        newp = asyncio.ensure_future(ctx.wait_for_event('page', timeout=15000))
        await pop.click('[data-testid=asset-trade]')
        tp = await newp; await tp.wait_for_load_state()
        ok('wallet: token Trade button deep-links #/token/<SYMBOL>', tp.url.endswith('cubwallet.github.io/trade/#/token/BTS'), tp.url)
        await tp.close()
        await pop.close()

        # ---- trade site (local build), connected watch-only ----
        page = await ctx.new_page()
        page.on('pageerror', lambda e: print('PAGEERR', e))
        await page.goto(URL + '#/token/BTS?quote=CNY')
        await page.wait_for_selector('[data-testid=connect]', timeout=30000)
        appr = await connect(ctx, page); await appr.click('[data-testid=approve]')
        await page.wait_for_selector('[data-testid=account-chip]', timeout=20000)
        await page.wait_for_selector('.book-row.ask', timeout=40000)
        await page.wait_for_function("() => Number(document.querySelector('[data-testid=price-chart]')?.dataset.candles || 0) > 3", timeout=40000)
        await page.wait_for_timeout(4000)
        prices = await page.locator('.book-row.ask > span:first-child, .book-row.bid > span:first-child').all_inner_texts()
        lens = {len(x.split('.')[-1]) for x in prices if '.' in x}
        ok('book: every price has the same number of decimals', len(lens) == 1, f'{len(prices)} prices, decimals {lens}')
        al = await page.evaluate("getComputedStyle(document.querySelector('.book-row.ask > span')).textAlign")
        ok('book: price column right-aligned', al == 'right', al)
        await shot(page, f'{T}/13-token-bts-cny.png')
        await shot(page, f'{T}/13b-order-book-aligned.png', el='[data-testid=book-panel]')
        await page.locator('[data-testid=book-tab] button').nth(1).click(); await page.wait_for_timeout(2500)
        tprices = await page.locator('[data-testid=trades] .book-row:not(.head) > span:first-child').all_inner_texts()
        tl = {len(x.split('.')[-1]) for x in tprices if '.' in x}
        times = await page.locator('[data-testid=trades] .book-row:not(.head) > span:nth-child(3)').all_inner_texts()
        ok('trades: same decimals for every price', len(tl) <= 1, f'{len(tprices)} trades, decimals {tl}, times e.g. {times[:1]}{times[-1:]}')
        await shot(page, f'{T}/14-trades-aligned.png', el='[data-testid=book-panel]')
        src = await page.inner_text('[data-testid=chart-source]')
        await shot(page, f'{T}/15-chart-source-last-tag.png', el='[data-testid=chart-panel]')
        print('chart source BTS/CNY:', src)
        slip = await page.inner_text('[data-testid=slippage] button.on')
        ok('trade site: default slippage 0.5%', slip.strip() == '0.5%', slip)
        await page.fill('[data-testid=swap-pay-input]', '1000'); await page.wait_for_timeout(3000)
        await shot(page, f'{T}/16-swap-default-slippage.png', el='.col-trade')
        # DEFI: pool vs book source
        await page.goto(URL + '#/token/DEFI'); await page.wait_for_selector('[data-testid=chart-source]', timeout=40000); await page.wait_for_timeout(5000)
        c = await page.get_attribute('[data-testid=price-chart]', 'data-candles'); s2 = await page.inner_text('[data-testid=chart-source]')
        ok('DEFI chart uses the denser source', int(c or 0) > 4, f'{c} candles from {s2}')
        await shot(page, f'{T}/17-token-defi-denser-source.png')
        # Portfolio activity
        await page.goto(URL + '#/portfolio')
        await page.wait_for_selector('[data-testid=activity-row]', timeout=60000); await page.wait_for_timeout(3000)
        n = await page.locator('[data-testid=activity-row]').count(); srcA = await page.inner_text('[data-testid=activity-source]')
        ok('portfolio: activity rows for abit', n > 0, f'{n} rows via {srcA}')
        await page.add_style_tag(content='.topbar{position:static !important}')  # keep the sticky header out of element shots
        await page.locator('[data-testid=activity]').scroll_into_view_if_needed()
        await shot(page, f'{T}/18-portfolio-activity-all.png', el='[data-testid=activity]')
        await shot(page, f'{T}/18b-portfolio-full.png', full=True)
        for i, name in [(1, 'swaps'), (2, 'fills'), (3, 'orders')]:
            await page.locator('[data-testid=activity-filter] button').nth(i).click()
            try: await page.wait_for_selector('[data-testid=activity-row]', timeout=40000)
            except Exception: pass
            await page.wait_for_timeout(2500)
            kinds = set(await page.locator('[data-testid=activity-row]').evaluate_all('els => els.map(e => e.dataset.kind)'))
            ok(f'activity filter {name}', len(kinds) > 0, str(kinds))
            await shot(page, f'{T}/19-activity-{name}.png', el='[data-testid=activity]')
        if await page.locator('[data-testid=activity-more]').count():
            before = await page.locator('[data-testid=activity-row]').count()
            await page.click('[data-testid=activity-more]'); await page.wait_for_timeout(8000)
            after = await page.locator('[data-testid=activity-row]').count()
            ok('activity: load more appends older rows', after > before, f'{before} -> {after}')
        await ctx.close()

        # ---- wallet swap default slippage (smoke build: non-watch account so the swap form is usable; nothing signed) ----
        ctx, ext_id = await setup(p, os.path.join(ROOT, 'dist-smoke'), smoke=True)
        pop = await ctx.new_page(); await pop.set_viewport_size({'width': 400, 'height': 640})
        await pop.goto(f'chrome-extension://{ext_id}/popup.html')
        await pop.wait_for_selector('[data-testid=tab-swap]', timeout=30000)
        await pop.click('[data-testid=tab-swap]'); await pop.wait_for_selector('[data-testid=swap-settings]', timeout=30000)
        await pop.wait_for_timeout(3000)
        await pop.click('[data-testid=swap-settings]'); await pop.wait_for_selector('[data-testid=swap-settings-pop]')
        cls = await pop.get_attribute('[data-testid=slip-50]', 'class')
        ok('wallet: swap default slippage 0.5%', 'on' in (cls or ''), cls)
        await shot(pop, f'{W}/03-wallet-swap-slippage-default.png')
        await ctx.close()
    print(f'\n{sum(1 for _, r in RESULTS if r)}/{len(RESULTS)} passed')

asyncio.run(main())
