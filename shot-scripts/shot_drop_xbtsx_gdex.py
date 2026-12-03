"""Before/after screenshots for dropping XBTSX and GDEX from the swap whitelist.

Usage:
  python3 shot-scripts/shot_drop_xbtsx_gdex.py before   # 0.18.0 extension + live trade site
  python3 shot-scripts/shot_drop_xbtsx_gdex.py after    # dist-smoke + local trade preview
  python3 shot-scripts/shot_drop_xbtsx_gdex.py after --trade-url http://127.0.0.1:5181/trade/
Nothing is broadcast. The wallet only adds a watch-only public account (abit).
"""
import argparse, asyncio, os, sys, tempfile
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
from smoke_onboarding import expected_extension_id, wait_onboarding_tab, onboard_create

OUT = os.path.join(ROOT, 'screenshots-docs', 'drop-xbtsx-gdex')
PW = 'smoke-test-password-123'
# Public mainnet account that holds both XBTSX.* and GDEX.* (watch-only, no keys).
WATCH = 'committee-account'
ASSET_XBTSX_STH = '1.3.4099'
ASSET_GDEX_USDT = '1.3.5286'
ASSET_GDEX_BTC = '1.3.2241'


def out_path(phase, name):
    os.makedirs(OUT, exist_ok=True)
    return os.path.join(OUT, f'{phase}-{name}')


async def shot(page, phase, name, full=True):
    path = out_path(phase, name)
    await page.wait_for_timeout(250)
    await page.screenshot(path=path, full_page=full)
    print('SHOT', path, flush=True)


async def launch_ext(p, ext):
    udd = tempfile.mkdtemp()
    ctx = await p.chromium.launch_persistent_context(
        udd, channel='chromium', headless=True,
        args=[f'--disable-extensions-except={ext}', f'--load-extension={ext}'],
        viewport={'width': 360, 'height': 640},
    )
    sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
    ext_id = sw.url.split('/')[2]
    print('extension', ext_id, 'expected', expected_extension_id(ext), flush=True)
    return ctx, ext_id


async def import_watch(popup, name):
    await popup.goto(popup.url.split('#')[0])
    if await popup.locator('[data-testid=home-add-account]').count():
        await popup.click('[data-testid=home-add-account]')
    else:
        await popup.click('[data-testid=account-switcher]')
        await popup.wait_for_selector('[data-testid=add-account], [data-testid=account-add], [data-testid=home-add-account]', timeout=15000)
        loc = popup.locator('[data-testid=add-account], [data-testid=account-add], [data-testid=home-add-account]').first
        if await loc.count():
            await loc.click()
    await popup.wait_for_selector('[data-testid=import-form]', timeout=20000)
    await popup.click('[data-testid=tab-watch]')
    await popup.fill('[data-testid=imp-name]', name)
    await popup.click('[data-testid=imp-submit]')
    await popup.wait_for_selector('[data-testid=home], [data-testid=balances]', timeout=60000)
    await popup.wait_for_selector('[data-testid=asset-row]', timeout=60000)
    # committee-account has many assets; wait until a known GDEX row is present
    try:
        await popup.wait_for_selector('[data-testid=asset-row][data-asset="1.3.5286"]', timeout=30000)
    except Exception:
        pass


async def screenshot_extension(phase, ext):
    async with async_playwright() as p:
        ctx, ext_id = await launch_ext(p, ext)
        ob = await wait_onboarding_tab(ctx, timeout=25)
        if not ob:
            page = await ctx.new_page()
            await page.goto(f'chrome-extension://{ext_id}/home.html#onboarding')
            ob = page
            print('opened onboarding manually', flush=True)
        await onboard_create(ob, PW)
        popup = await ctx.new_page()
        await popup.set_viewport_size({'width': 360, 'height': 640})
        await popup.goto(f'chrome-extension://{ext_id}/popup.html')
        await popup.wait_for_selector('[data-testid=home-empty], [data-testid=home]', timeout=20000)
        # Use the bundled whitelist only. Otherwise the still-unmerged list on origin/main
        # is fetched and would put XBTSX/GDEX back into the verified section.
        await popup.evaluate("() => chrome.runtime.sendMessage({ type: 'updatePreferences', prefs: { remoteWhitelist: false } })")
        await import_watch(popup, WATCH)
        await popup.wait_for_timeout(2000)
        await shot(popup, phase, 'home-balances.png', full=True)

        # Scroll known XBTSX/GDEX rows into view (viewport shot) and open asset detail.
        for asset_id, name in ((ASSET_XBTSX_STH, 'xbtsx-sth'),
                               (ASSET_GDEX_USDT, 'gdex-usdt'),
                               (ASSET_GDEX_BTC, 'gdex-btc')):
            row = popup.locator(f'[data-testid=asset-row][data-asset="{asset_id}"]')
            if await row.count():
                await row.first.scroll_into_view_if_needed()
                await popup.wait_for_timeout(200)
                await shot(popup, phase, f'home-row-{name}.png', full=False)
                await row.first.click()
                await popup.wait_for_selector('[data-testid=asset-detail]', timeout=15000)
                await shot(popup, phase, f'asset-detail-{name}.png', full=True)
                await popup.click('[data-testid=back]')
                await popup.wait_for_selector('[data-testid=home]', timeout=15000)
            else:
                print('MISSING row', asset_id, flush=True)

        # Swap picker: the home Swap button is disabled for watch-only, but the tab bar still opens it.
        await popup.goto(f'chrome-extension://{ext_id}/popup.html')
        await popup.wait_for_selector('[data-testid=tab-swap]', timeout=30000)
        await popup.click('[data-testid=tab-swap]')
        await popup.wait_for_selector('[data-testid=swap-screen]', timeout=20000)
        await popup.click('[data-testid=swap-to]')
        await popup.wait_for_selector('[data-testid=asset-picker]', timeout=20000)
        await popup.wait_for_selector('[data-testid=picker-sec-verified]', timeout=20000)
        await shot(popup, phase, 'swap-picker-verified.png', full=True)

        await popup.fill('[data-testid=asset-search]', 'XBTSX.USDT')
        await popup.wait_for_timeout(1500)
        await shot(popup, phase, 'swap-picker-search-xbtsx-usdt.png', full=True)

        await popup.fill('[data-testid=asset-search]', 'GDEX.USDT')
        await popup.wait_for_timeout(1500)
        await shot(popup, phase, 'swap-picker-search-gdex-usdt.png', full=True)

        await popup.fill('[data-testid=asset-search]', 'I0B.XRP')
        await popup.wait_for_timeout(2000)
        await shot(popup, phase, 'swap-picker-lookalike-iob.png', full=True)

        await ctx.close()


async def screenshot_trade(phase, trade_url):
    async with async_playwright() as p:
        browser = await p.chromium.launch(channel='chromium', headless=True)
        page = await browser.new_page(viewport={'width': 1280, 'height': 900})
        page.set_default_timeout(60000)
        await page.goto(trade_url.rstrip('/') + '/#/tokens', wait_until='domcontentloaded')
        await page.wait_for_selector('[data-testid=token-table], [data-testid=tokens-page]', timeout=60000)
        # wait for rows to render
        try:
            await page.wait_for_selector('[data-testid=token-row]', timeout=40000)
        except Exception:
            pass
        await page.wait_for_timeout(2000)
        await shot(page, phase, 'trade-tokens.png', full=True)

        await page.goto(trade_url.rstrip('/') + '/#/token/BTS', wait_until='domcontentloaded')
        await page.wait_for_timeout(3000)
        await shot(page, phase, 'trade-token-bts.png', full=False)

        await page.goto(trade_url.rstrip('/') + '/#/token/XBTSX.USDT', wait_until='domcontentloaded')
        await page.wait_for_timeout(3000)
        await shot(page, phase, 'trade-token-xbtsx-usdt.png', full=False)

        await page.goto(trade_url.rstrip('/') + '/#/token/GDEX.USDT', wait_until='domcontentloaded')
        await page.wait_for_timeout(3000)
        await shot(page, phase, 'trade-token-gdex-usdt.png', full=False)
        await browser.close()


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('phase', choices=['before', 'after', 'trade-before', 'trade-after', 'ext-before', 'ext-after'])
    ap.add_argument('--ext', default='')
    ap.add_argument('--trade-url', default='')
    args = ap.parse_args()
    phase = 'before' if 'before' in args.phase else 'after'
    if args.phase in ('before', 'ext-before', 'after', 'ext-after'):
        ext = args.ext or ('/home/box/extensions/bts-wallet' if phase == 'before' else os.path.join(ROOT, 'dist-smoke'))
        if not os.path.isdir(ext):
            raise SystemExit(f'extension dir missing: {ext}')
        await screenshot_extension(phase, ext)
    if args.phase in ('before', 'trade-before', 'after', 'trade-after'):
        url = args.trade_url or ('https://cubwallet.github.io/trade/' if phase == 'before' else 'http://127.0.0.1:5181/trade/')
        await screenshot_trade(phase, url)


if __name__ == '__main__':
    asyncio.run(main())
