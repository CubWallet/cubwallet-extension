"""Screenshots: wallet asset list verified badges + BTC/JPY on trade tokens.

Uses a temporary Chromium profile (does not touch /home/box/chrome-profile).
Watch-only committee-account; nothing is broadcast.
"""
import asyncio, os, sys, tempfile
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
from smoke_onboarding import expected_extension_id, wait_onboarding_tab, onboard_create

OUT = os.environ.get('SHOT_OUT', '/workspace/whitelist-shots')
EXT = os.path.join(ROOT, 'dist-smoke')
TRADE_URL = os.environ.get('TRADE_URL', 'http://127.0.0.1:5183/trade/')
PW = 'smoke-test-password-123'


def out_path(name):
    os.makedirs(OUT, exist_ok=True)
    return os.path.join(OUT, name)


async def shot(page, name, full=True):
    path = out_path(name)
    await page.wait_for_timeout(300)
    await page.screenshot(path=path, full_page=full)
    print('SHOT', path, flush=True)


async def launch_ext(p, ext):
    udd = tempfile.mkdtemp(prefix='wl-badge-shot-')
    ctx = await p.chromium.launch_persistent_context(
        udd, channel='chromium', headless=True, locale='zh-CN',
        args=[f'--disable-extensions-except={ext}', f'--load-extension={ext}'],
        viewport={'width': 360, 'height': 640},
    )
    sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
    ext_id = sw.url.split('/')[2]
    print('extension', ext_id, 'expected', expected_extension_id(ext), 'profile', udd, flush=True)
    return ctx, ext_id


async def import_committee(popup):
    if await popup.locator('[data-testid=home-add-account]').count():
        await popup.click('[data-testid=home-add-account]')
    else:
        await popup.click('[data-testid=account-switcher]')
        await popup.wait_for_selector('[data-testid=add-account], [data-testid=account-add], [data-testid=home-add-account]', timeout=15000)
        await popup.locator('[data-testid=add-account], [data-testid=account-add], [data-testid=home-add-account]').first.click()
    await popup.wait_for_selector('[data-testid=import-form]', timeout=20000)
    await popup.click('[data-testid=tab-watch]')
    await popup.fill('[data-testid=imp-name]', 'committee-account')
    await popup.click('[data-testid=imp-submit]')
    await popup.wait_for_selector('[data-testid=home], [data-testid=balances]', timeout=60000)
    await popup.wait_for_timeout(800)


async def screenshot_extension():
    async with async_playwright() as p:
        ctx, ext_id = await launch_ext(p, EXT)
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
        await popup.evaluate(
            """() => chrome.runtime.sendMessage({
              type: 'updatePreferences',
              prefs: { language: 'zh', theme: 'light', remoteWhitelist: false }
            })"""
        )
        await import_committee(popup)
        await popup.wait_for_selector('[data-testid=asset-row]', timeout=30000)
        # badges should appear on bundled whitelist assets (BTS, CNY, …)
        badges = popup.locator('[data-testid=verified-badge]')
        await badges.first.wait_for(timeout=15000)
        print('home badges', await badges.count(), flush=True)
        await shot(popup, '01-wallet-home-asset-list-badges.png', full=False)

        # asset detail of first badged row
        row = popup.locator('[data-testid=asset-row]').filter(has=popup.locator('[data-testid=verified-badge]')).first
        await row.click()
        await popup.wait_for_selector('[data-testid=verified-badge], h1', timeout=20000)
        await popup.wait_for_timeout(400)
        await shot(popup, '02-wallet-asset-detail-badge.png', full=False)
        if await popup.locator('[data-testid=back], [data-testid=page-back]').count():
            await popup.locator('[data-testid=back], [data-testid=page-back]').first.click()
        else:
            await popup.go_back()
        await popup.wait_for_selector('[data-testid=asset-row]', timeout=15000)

        # send picker
        if await popup.locator('[data-testid=tab-send], [data-testid=btn-send], [data-testid=home-send]').count():
            await popup.locator('[data-testid=tab-send], [data-testid=btn-send], [data-testid=home-send]').first.click()
        else:
            # header or action row
            loc = popup.get_by_text('转账', exact=True)
            if await loc.count():
                await loc.first.click()
        await popup.wait_for_timeout(600)
        # open asset picker if needed
        if await popup.locator('[data-testid=send-asset-row]').count() == 0:
            if await popup.locator('[data-testid=send-asset], [data-testid=pick-asset-btn]').count():
                await popup.locator('[data-testid=send-asset], [data-testid=pick-asset-btn]').first.click()
            else:
                # the selected-asset chip
                chip = popup.locator('.asset-pick, [data-testid=send-pick-asset]').first
                if await chip.count():
                    await chip.click()
        try:
            await popup.wait_for_selector('[data-testid=send-asset-row]', timeout=10000)
            print('send picker badges', await popup.locator('[data-testid=send-asset-row] [data-testid=verified-badge]').count(), flush=True)
            await shot(popup, '03-wallet-send-asset-picker-badges.png', full=False)
        except Exception as e:
            print('send picker skip', e, flush=True)
            await shot(popup, '03-wallet-send-fallback.png', full=False)
            if await popup.locator('[data-testid=back], [data-testid=page-back]').count():
                await popup.locator('[data-testid=back], [data-testid=page-back]').first.click()
            else:
                await popup.goto(f'chrome-extension://{ext_id}/popup.html')
                await popup.wait_for_selector('[data-testid=asset-row]', timeout=20000)

        # back home then swap picker, scroll to BTC/JPY
        if await popup.locator('[data-testid=tab-swap]').count() == 0:
            if await popup.locator('[data-testid=back], [data-testid=page-back]').count():
                await popup.locator('[data-testid=back], [data-testid=page-back]').first.click()
            else:
                await popup.goto(f'chrome-extension://{ext_id}/popup.html')
            await popup.wait_for_selector('[data-testid=tab-swap]', timeout=20000)
        await popup.click('[data-testid=tab-swap]')
        await popup.wait_for_selector('[data-testid=swap-screen]', timeout=20000)
        await popup.click('[data-testid=swap-to]')
        await popup.wait_for_selector('[data-testid=asset-picker], [data-testid=pick-asset]', timeout=20000)
        for sym in ('BTC', 'JPY'):
            loc = popup.locator(f'[data-testid=pick-asset][data-symbol="{sym}"]')
            await loc.first.wait_for(timeout=20000)
            badge = loc.first.locator('[data-testid=verified-badge]')
            assert await badge.count() > 0, f'{sym} row missing verified badge'
            await loc.first.scroll_into_view_if_needed()
            await popup.wait_for_timeout(300)
            await shot(popup, f'04-wallet-swap-picker-{sym.lower()}.png', full=False)
        await ctx.close()


async def screenshot_trade():
    async with async_playwright() as p:
        browser = await p.chromium.launch(channel='chromium', headless=True)
        page = await browser.new_page(viewport={'width': 1280, 'height': 1200}, locale='zh-CN')
        page.set_default_timeout(60000)
        await page.add_init_script("() => localStorage.setItem('bts-trade-lang', 'zh')")
        await page.goto(TRADE_URL.rstrip('/') + '/#/tokens', wait_until='domcontentloaded')
        await page.wait_for_selector('[data-testid=token-table], [data-testid=tokens-page], [data-testid=token-row]', timeout=60000)
        try:
            await page.wait_for_selector('[data-testid=token-row]', timeout=40000)
        except Exception:
            pass
        for sym in ('BTC', 'JPY'):
            row = page.locator(f'[data-testid=token-row][data-symbol="{sym}"]')
            await row.first.wait_for(timeout=40000)
            await row.first.scroll_into_view_if_needed()
            await page.wait_for_timeout(400)
        await shot(page, '05-trade-tokens-btc-jpy.png', full=False)
        await page.goto(TRADE_URL.rstrip('/') + '/#/token/BTC', wait_until='domcontentloaded')
        await page.wait_for_timeout(2000)
        await shot(page, '06-trade-token-btc.png', full=False)
        await page.goto(TRADE_URL.rstrip('/') + '/#/token/JPY', wait_until='domcontentloaded')
        await page.wait_for_timeout(2000)
        await shot(page, '07-trade-token-jpy.png', full=False)
        await browser.close()


async def main():
    if not os.path.isdir(EXT):
        raise SystemExit(f'extension dir missing: {EXT}')
    await screenshot_extension()
    await screenshot_trade()


if __name__ == '__main__':
    asyncio.run(main())
