"""Chinese-UI screenshots for adding EVRAZ to the swap whitelist.

Uses a temporary Chromium profile (does not touch /home/box/chrome-profile).
Nothing is broadcast. Onboarding creates an empty wallet only.
"""
import asyncio, os, sys, tempfile
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
from smoke_onboarding import expected_extension_id, wait_onboarding_tab, onboard_create

OUT = os.path.join(ROOT, 'screenshots-docs', 'evraz-whitelist')
EXT = os.path.join(ROOT, 'dist-smoke')
TRADE_URL = os.environ.get('TRADE_URL', 'http://127.0.0.1:5182/trade/')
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
    udd = tempfile.mkdtemp(prefix='evraz-shot-')
    ctx = await p.chromium.launch_persistent_context(
        udd, channel='chromium', headless=True, locale='zh-CN',
        args=[f'--disable-extensions-except={ext}', f'--load-extension={ext}'],
        viewport={'width': 360, 'height': 640},
    )
    sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
    ext_id = sw.url.split('/')[2]
    print('extension', ext_id, 'expected', expected_extension_id(ext), 'profile', udd, flush=True)
    return ctx, ext_id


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
        # Watch-only public account so the swap tab can render (no keys, nothing is broadcast).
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
        await popup.wait_for_timeout(500)
        await popup.wait_for_selector('[data-testid=tab-swap]', timeout=30000)
        await popup.click('[data-testid=tab-swap]')
        await popup.wait_for_selector('[data-testid=swap-screen]', timeout=20000)
        await popup.click('[data-testid=swap-to]')
        await popup.wait_for_selector('[data-testid=asset-picker]', timeout=20000)
        await popup.wait_for_selector('[data-testid=picker-sec-verified]', timeout=20000)
        evraz = popup.locator('[data-testid=pick-asset][data-symbol="EVRAZ"]')
        await evraz.first.wait_for(timeout=20000)
        # Confirm verified badge is present on the EVRAZ row
        badge = evraz.first.locator('[data-testid=verified-badge]')
        assert await badge.count() > 0, 'EVRAZ row missing verified badge'
        await evraz.first.scroll_into_view_if_needed()
        await popup.wait_for_timeout(400)
        # Viewport shot with EVRAZ visible in the verified section
        await shot(popup, '01-swap-picker-verified-evraz.png', full=False)
        await ctx.close()


async def screenshot_trade():
    async with async_playwright() as p:
        browser = await p.chromium.launch(channel='chromium', headless=True)
        page = await browser.new_page(viewport={'width': 1280, 'height': 1200}, locale='zh-CN')
        page.set_default_timeout(60000)
        await page.add_init_script("() => localStorage.setItem('bts-trade-lang', 'zh')")
        await page.goto(TRADE_URL.rstrip('/') + '/#/tokens', wait_until='domcontentloaded')
        await page.wait_for_selector('[data-testid=token-table], [data-testid=tokens-page]', timeout=60000)
        try:
            await page.wait_for_selector('[data-testid=token-row]', timeout=40000)
        except Exception:
            pass
        evraz = page.locator('[data-testid=token-row][data-symbol="EVRAZ"]')
        await evraz.first.wait_for(timeout=40000)
        await evraz.first.scroll_into_view_if_needed()
        await page.wait_for_timeout(800)
        try:
            await page.wait_for_function("() => document.body.innerText.includes('安装小熊钱包')", timeout=8000)
        except Exception:
            pass
        await page.wait_for_timeout(800)
        await shot(page, '02-trade-tokens-evraz.png', full=False)

        await page.goto(TRADE_URL.rstrip('/') + '/#/token/EVRAZ', wait_until='domcontentloaded')
        await page.wait_for_selector('[data-testid=token-page][data-symbol="EVRAZ"]', timeout=30000)
        await page.wait_for_timeout(2500)
        await shot(page, '03-trade-token-evraz.png', full=False)
        await browser.close()


async def main():
    if not os.path.isdir(EXT):
        raise SystemExit(f'extension dir missing: {EXT}')
    await screenshot_extension()
    await screenshot_trade()


if __name__ == '__main__':
    asyncio.run(main())
