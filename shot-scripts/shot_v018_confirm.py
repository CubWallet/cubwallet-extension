"""Before/after screenshots of CubWallet confirmation screens.
Never broadcasts: in-wallet flows stop at confirm and go back; dApp requests are sign-only and rejected.
Usage:
  python3 shot-scripts/shot_v018_confirm.py before /tmp/bts-v017-smoke/dist-smoke
  python3 shot-scripts/shot_v018_confirm.py after  dist-smoke
"""
import asyncio, os, sys, tempfile, threading, http.server, socketserver, functools
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'scripts'))
from playwright.async_api import async_playwright
from smoke_onboarding import wait_onboarding_tab, onboard_create

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TAG = sys.argv[1] if len(sys.argv) > 1 else 'after'  # before | after
EXT = os.path.abspath(sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'dist-smoke'))
SITE = os.path.join(ROOT, 'examples', 'dapp-test')
OUT = os.path.join(ROOT, 'screenshots-docs', 'v0.18-confirm')
os.makedirs(OUT, exist_ok=True)
PW = 'smoke-test-password-123'
TEST_WIF = '5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3'  # public example WIF, not a real account key
ARGS = [f'--disable-extensions-except={EXT}', f'--load-extension={EXT}',
        '--disable-features=DisableLoadExtensionCommandLineSwitch']

def path(name):
    return os.path.join(OUT, f'{TAG}-{name}')

async def shot(page, name, full=True):
    await page.wait_for_timeout(400)
    await page.screenshot(path=path(name), full_page=full)
    print('SHOT', path(name), flush=True)

async def open_details(page):
    btn = page.locator('[data-testid=details-toggle]')
    if await btn.count() and await page.locator('[data-testid=details-body]').count() == 0:
        await btn.click()
        await page.wait_for_timeout(200)

async def wait_approval(page, timeout=30000):
    await page.wait_for_selector(
        '[data-testid=risk-wall], [data-testid=confirm-summary], [data-testid=headline], [data-testid=op], [data-testid=send-confirm], [data-testid=swap-confirm], [data-testid=defi-confirm], [data-testid=security-confirm]',
        timeout=timeout,
    )

async def reject(page):
    try:
        if await page.locator('[data-testid=reject]').count():
            await page.click('[data-testid=reject]', timeout=5000)
            return
    except Exception:
        pass
    try:
        await page.close()
    except Exception:
        pass

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

async def setup_wallet(ctx):
    ob = await wait_onboarding_tab(ctx)
    await onboard_create(ob, PW)
    sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
    ext_id = sw.url.split('/')[2]
    popup = await ctx.new_page()
    await popup.set_viewport_size({'width': 360, 'height': 640})
    await popup.goto(f'chrome-extension://{ext_id}/popup.html')
    await popup.click('[data-testid=home-add-account]')
    await popup.click('[data-testid=tab-watch]')
    await popup.fill('[data-testid=imp-name]', 'committee-account')
    await popup.click('[data-testid=imp-submit]')
    await popup.wait_for_selector('[data-testid=balances] li, [data-testid=asset-row]', timeout=60000)
    r = await popup.evaluate(
        "(wif) => chrome.runtime.sendMessage({type:'debugImportUnchecked', name:'committee-account', wif, memo:true})",
        TEST_WIF,
    )
    print('debugImportUnchecked', r, flush=True)
    await popup.evaluate("chrome.runtime.sendMessage({type:'updatePreferences', prefs:{language:'zh'}})")
    await popup.goto(f'chrome-extension://{ext_id}/popup.html')
    await popup.wait_for_selector('[data-testid=act-send], [data-testid=topbar]', timeout=30000)
    return ext_id, popup

async def shot_send(popup):
    await popup.goto(popup.url.split('#')[0] if popup.url else popup.url)
    # reload home
    ext = popup.url.split('/')[2] if 'chrome-extension://' in popup.url else None
    if ext:
        await popup.goto(f'chrome-extension://{ext}/popup.html')
    await popup.wait_for_selector('[data-testid=act-send]:not([disabled])', timeout=30000)
    await popup.click('[data-testid=act-send]')
    await popup.wait_for_selector('[data-testid=send-screen], [data-testid=send-form]', timeout=15000)
    if await popup.locator('[data-testid=send-asset-row]').count():
        # click BTS if listed
        loc = popup.locator('[data-testid=send-asset-row][data-symbol=BTS]')
        if await loc.count():
            await loc.first.click()
        else:
            await popup.locator('[data-testid=send-asset-row]').first.click()
    await popup.wait_for_selector('[data-testid=send-form], [data-testid=send-to]', timeout=15000)
    await popup.fill('[data-testid=send-to]', 'init0')
    await popup.wait_for_selector('[data-testid=send-to-resolved]', timeout=20000)
    await popup.fill('[data-testid=send-amount]', '0.00001')
    await popup.click('[data-testid=send-next]')
    await popup.wait_for_selector('[data-testid=send-confirm-page]', timeout=30000)
    await shot(popup, 'send.png')
    if await popup.locator('[data-testid=details-toggle]').count():
        await open_details(popup)
        await shot(popup, 'send-details.png')
        if await popup.locator('[data-testid=details-toggle]').count():
            await popup.click('[data-testid=details-toggle]')
    await popup.click('[data-testid=send-confirm-back]')

async def shot_swap(popup, ext_id):
    await popup.goto(f'chrome-extension://{ext_id}/popup.html')
    await popup.wait_for_selector('[data-testid=act-swap]:not([disabled])', timeout=30000)
    await popup.click('[data-testid=act-swap]')
    await popup.wait_for_selector('[data-testid=swap-screen], [data-testid=swap-amount]', timeout=20000)
    # ensure from=BTS, to=CNY
    from_lbl = await popup.inner_text('[data-testid=swap-from]')
    if 'BTS' not in from_lbl:
        if await popup.locator('[data-testid=swap-flip]').count():
            await popup.click('[data-testid=swap-flip]')
            await popup.wait_for_timeout(500)
    to_lbl = await popup.inner_text('[data-testid=swap-to]')
    if 'CNY' not in to_lbl:
        await popup.click('[data-testid=swap-to]')
        await popup.wait_for_selector('[data-testid=asset-row], [data-testid=picker-row], .picker-list', timeout=15000)
        loc = popup.locator('[data-symbol=CNY], [data-testid=picker-row]:has-text("CNY")')
        if await loc.count():
            await loc.first.click()
        else:
            # try search
            if await popup.locator('[data-testid=asset-search], input').count():
                await popup.fill('[data-testid=asset-search], .picker-list ~ input, input', 'CNY')
                await popup.wait_for_timeout(400)
                loc = popup.locator(':text-is("CNY")')
                if await loc.count():
                    await loc.first.click()
    await popup.fill('[data-testid=swap-amount]', '1')
    await popup.wait_for_selector('[data-testid=swap-next]:not([disabled]), [data-testid=swap-out]', timeout=40000)
    # wait until next is enabled
    for _ in range(20):
        if await popup.locator('[data-testid=swap-next]:not([disabled])').count():
            break
        await popup.wait_for_timeout(500)
    await popup.click('[data-testid=swap-next]')
    await popup.wait_for_selector('[data-testid=swap-confirm-page]', timeout=30000)
    await shot(popup, 'swap.png')
    if await popup.locator('[data-testid=details-toggle]').count():
        await open_details(popup)
        await shot(popup, 'swap-details.png')
    await popup.click('[data-testid=swap-confirm-back]')

async def shot_order(popup, ext_id):
    # DeFi / orders lives under swap tabs or menu
    await popup.goto(f'chrome-extension://{ext_id}/popup.html')
    await popup.wait_for_selector('[data-testid=act-swap]:not([disabled])', timeout=30000)
    await popup.click('[data-testid=act-swap]')
    # look for orders tab
    tab = popup.locator('[data-testid=swap-tabs] >> text=挂单, [data-testid=tab-orders], button:has-text("挂单")')
    await popup.wait_for_timeout(800)
    if await tab.count():
        await tab.first.click()
    elif await popup.locator('text=挂单').count():
        await popup.locator('text=挂单').first.click()
    await popup.wait_for_selector('[data-testid=defi-orders], [data-testid=order-amount]', timeout=20000)
    await popup.fill('[data-testid=order-amount]', '1')
    # wait for mid price to fill
    for _ in range(20):
        price = await popup.input_value('[data-testid=order-price]')
        if price:
            break
        await popup.wait_for_timeout(500)
    if not await popup.input_value('[data-testid=order-price]'):
        await popup.fill('[data-testid=order-price]', '0.1')
    await popup.click('[data-testid=order-continue]')
    await popup.wait_for_selector('[data-testid=defi-confirm]', timeout=30000)
    await shot(popup, 'limit-order.png')
    if await popup.locator('[data-testid=details-toggle]').count():
        await open_details(popup)
        await shot(popup, 'limit-order-details.png')
    # back
    back = popup.locator('[data-testid=defi-confirm-back], .page-header button, [data-testid=reject]')
    if await back.count():
        await back.first.click()
    else:
        await popup.keyboard.press('Escape')

async def shot_security(popup, ext_id):
    await popup.goto(f'chrome-extension://{ext_id}/popup.html')
    await popup.wait_for_selector('[data-testid=menu]', timeout=20000)
    await popup.click('[data-testid=menu]')
    await popup.click('[data-testid=menu-settings]')
    await popup.wait_for_selector('[data-testid=settings-permissions]', timeout=15000)
    await popup.click('[data-testid=settings-permissions]')
    await popup.wait_for_selector('[data-testid=security-screen], [data-testid=gen-memo]', timeout=20000)
    if await popup.locator('[data-testid=gen-memo]').count():
        await popup.click('[data-testid=gen-memo]')
        await popup.wait_for_timeout(800)
    if await popup.locator('[data-testid=security-continue]:not([disabled])').count():
        await popup.click('[data-testid=security-continue]')
        await popup.wait_for_selector('[data-testid=security-confirm]', timeout=30000)
        await shot(popup, 'permissions.png')
        # go back, never sign
        if await popup.locator('[data-testid=security-back]').count():
            await popup.click('[data-testid=security-back]')
        else:
            back = popup.locator('.page-header button').first
            if await back.count():
                await back.click()
    else:
        print('SKIP permissions (continue disabled)', flush=True)

async def shot_ltm_form(popup, ext_id):
    """committee-account is already LTM; still open the page. Real LTM confirm comes from the dApp."""
    await popup.goto(f'chrome-extension://{ext_id}/popup.html')
    await popup.wait_for_selector('[data-testid=tab-defi]', timeout=20000)
    await popup.click('[data-testid=tab-defi]')
    await popup.wait_for_selector('[data-testid=defi-ltm]', timeout=20000)
    await popup.click('[data-testid=defi-ltm]')
    await popup.wait_for_selector('[data-testid=defi-ltm-form]', timeout=20000)
    await shot(popup, 'ltm-form.png')

async def main():
    srv = socketserver.TCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=SITE))
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    print('dapp at', f'http://127.0.0.1:{port}/', 'ext', EXT, 'tag', TAG, flush=True)
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(
            tempfile.mkdtemp(), channel='chromium', headless=True,
            args=ARGS, viewport={'width': 400, 'height': 680}, locale='zh-CN',
        )
        ext_id, popup = await setup_wallet(ctx)
        print('ext_id', ext_id, flush=True)

        # ---- in-wallet ----
        try:
            await shot_send(popup)
        except Exception as e:
            print('FAIL send', e, flush=True)
        try:
            await shot_swap(popup, ext_id)
        except Exception as e:
            print('FAIL swap', e, flush=True)
        try:
            await shot_order(popup, ext_id)
        except Exception as e:
            print('FAIL order', e, flush=True)
        try:
            await shot_security(popup, ext_id)
        except Exception as e:
            print('FAIL permissions', e, flush=True)
        try:
            await shot_ltm_form(popup, ext_id)
        except Exception as e:
            print('FAIL ltm-form', e, flush=True)

        # ---- dApp ----
        dapp = await ctx.new_page()
        await dapp.set_viewport_size({'width': 1100, 'height': 800})
        await dapp.goto(f'http://127.0.0.1:{port}/')
        await dapp.wait_for_function("() => window.bitshares", timeout=20000)

        async with ctx.expect_page() as pinfo:
            await dapp.click('[data-testid=connect]')
        appr = await pinfo.value
        await appr.set_viewport_size({'width': 400, 'height': 680})
        await appr.wait_for_selector('[data-testid=approve]', timeout=20000)
        await shot(appr, 'dapp-connect.png')
        await appr.click('[data-testid=approve]')
        await dapp.wait_for_function("document.querySelector('[data-testid=accounts]').textContent.includes('1.2.0')", timeout=15000)

        # transfer sign-only
        await dapp.fill('[data-testid=tf-to]', 'init0')
        await dapp.fill('[data-testid=tf-amount]', '100')
        await dapp.fill('[data-testid=tf-asset]', 'BTS')
        async with ctx.expect_page(timeout=45000) as pinfo:
            await dapp.click('[data-testid=tf-submit]')
        appr = await pinfo.value
        await appr.set_viewport_size({'width': 400, 'height': 680})
        await wait_approval(appr)
        await shot(appr, 'dapp-transfer.png')
        await open_details(appr)
        await shot(appr, 'dapp-transfer-details.png')
        await reject(appr)

        # limit order
        for k, v in {'sellAmount': '1', 'sellAsset': 'BTS', 'recvAmount': '0.1', 'recvAsset': 'CNY'}.items():
            await dapp.fill(f'#form-order [name={k}]', v)
        async with ctx.expect_page(timeout=45000) as pinfo:
            await dapp.click('#form-order button[type=submit]')
        appr = await pinfo.value
        await appr.set_viewport_size({'width': 400, 'height': 680})
        await wait_approval(appr)
        await shot(appr, 'dapp-limit-order.png')
        await reject(appr)

        async def anyop(name):
            await dapp.select_option('[data-testid=anyop-select]', name)
            async with ctx.expect_page(timeout=45000) as pinfo:
                await dapp.click('[data-testid=anyop-submit]', timeout=15000)
            appr = await pinfo.value
            await appr.set_viewport_size({'width': 400, 'height': 720})
            await wait_approval(appr)
            return appr

        # LTM
        try:
            appr = await anyop('account_upgrade')
            await shot(appr, 'dapp-ltm.png')
            await reject(appr)
        except Exception as e:
            print('FAIL dapp-ltm', e, flush=True)

        # swap / pool exchange
        try:
            appr = await anyop('liquidity_pool_exchange')
            await shot(appr, 'dapp-swap.png')
            await open_details(appr)
            await shot(appr, 'dapp-swap-details.png')
            await reject(appr)
        except Exception as e:
            print('FAIL dapp-swap', e, flush=True)

        # proposal (high risk because nested account_update owner)
        try:
            appr = await anyop('proposal_create')
            await shot(appr, 'dapp-proposal.png')
            # do not type the name / approve; risk wall must stay visible
            await reject(appr)
        except Exception as e:
            print('FAIL dapp-proposal', e, flush=True)

        # account permission change (high risk)
        try:
            appr = await anyop('account_update')
            await shot(appr, 'dapp-permissions.png')
            await reject(appr)
        except Exception as e:
            print('FAIL dapp-permissions', e, flush=True)

        await ctx.close()
    srv.shutdown()
    print('done', TAG, flush=True)

if __name__ == '__main__':
    asyncio.run(main())
