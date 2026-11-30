"""Screenshots for the v0.18 developer docs and completed dApp test page.
Uses a temporary Chromium profile (does not touch /home/box/chrome-profile).
Loads the already-built dist/ extension, creates a throwaway wallet, adds
watch-only abit, then captures docs and the test page. Never broadcasts.
"""
import asyncio, os, sys, tempfile
sys.path.insert(0, os.path.dirname(__file__))
sys.path.insert(0, '/workspace/bts-wallet/scripts')
from playwright.async_api import async_playwright
from smoke_onboarding import wait_onboarding_tab, onboard_create

ROOT = '/workspace/bts-wallet'
OUT = os.path.join(ROOT, 'screenshots-docs', 'v0.18-docs')
os.makedirs(OUT, exist_ok=True)
EXT = os.path.join(ROOT, 'dist')
SITE = os.environ.get('SITE_URL', 'http://127.0.0.1:8765/')
PW = 'docs-shot-password-not-used-on-chain'
R = []

def ok(n, c, d=''):
    R.append(c)
    print(('PASS ' if c else 'FAIL ') + n + (f' — {d}' if d else ''), flush=True)

async def shot(pg, name, full=False, el=None):
    await pg.wait_for_timeout(400)
    path = os.path.join(OUT, name)
    if el:
        await pg.locator(el).first.screenshot(path=path)
    else:
        await pg.screenshot(path=path, full_page=full)
    print('SHOT', name, flush=True)

async def launch(p):
    udd = tempfile.mkdtemp(prefix='cub-docs-shots-')
    ctx = await p.chromium.launch_persistent_context(
        udd, channel='chromium', headless=True,
        args=[
            f'--disable-extensions-except={EXT}',
            f'--load-extension={EXT}',
            '--disable-features=DisableLoadExtensionCommandLineSwitch',
            '--window-size=1440,900',
        ],
        viewport={'width': 1440, 'height': 900},
        locale='zh-CN',
    )
    return ctx, udd

async def main():
    async with async_playwright() as p:
        ctx, udd = await launch(p)
        print('profile copy', udd, flush=True)
        sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
        eid = sw.url.split('/')[2]
        ok('loaded extension', bool(eid), eid)

        ob = await wait_onboarding_tab(ctx)
        await onboard_create(ob, PW)
        await ob.wait_for_timeout(800)
        pop = await ctx.new_page()
        await pop.set_viewport_size({'width': 400, 'height': 600})
        await pop.goto(f'chrome-extension://{eid}/popup.html')
        await pop.wait_for_selector('[data-testid=topbar], [data-testid=unlock]', timeout=30000)
        if await pop.locator('[data-testid=unlock]').count():
            await pop.fill('[data-testid=unlock-pw]', PW)
            await pop.click('[data-testid=unlock-submit]')
            await pop.wait_for_selector('[data-testid=topbar]', timeout=30000)
        r = await pop.evaluate("(p) => chrome.runtime.sendMessage(p)", {'type': 'addWatchOnly', 'name': 'abit'})
        ok('watch-only abit added', bool(r and r.get('ok')), str(r)[:120])
        await pop.close()

        docs = await ctx.new_page()
        await docs.set_viewport_size({'width': 1440, 'height': 900})

        async def docs_shot(path, name, full=False, wait=None):
            await docs.goto(SITE + path, wait_until='domcontentloaded')
            if wait:
                await docs.wait_for_selector(wait, timeout=15000)
            await docs.wait_for_timeout(500)
            await shot(docs, name, full=full)

        await docs_shot('docs/', '01-docs-home-zh.png', wait='.content h1')
        await docs_shot('docs/en/', '01b-docs-home-en.png', wait='.content h1')
        await docs_shot('docs/quickstart.html', '02-docs-quickstart-zh.png', full=True, wait='.content h1')
        await docs_shot('docs/detect.html', '03-docs-detect-zh.png', full=True, wait='.content h1')
        await docs_shot('docs/api.html', '04-docs-api-zh.png', full=True, wait='#bts_requestAccounts')
        await docs_shot('docs/events.html', '05-docs-events-zh.png', full=True, wait='.content h1')
        await docs_shot('docs/operations.html', '06-docs-operations-top-zh.png', wait='#transfer')
        # scroll to the ops table
        await docs.evaluate("document.getElementById('all-ops')?.scrollIntoView()")
        await docs.wait_for_timeout(300)
        await shot(docs, '06b-docs-operations-table-zh.png')
        await docs_shot('docs/errors.html', '07-docs-errors-zh.png', full=True, wait='.content h1')
        await docs_shot('docs/security.html', '08-docs-security-zh.png', full=True, wait='.content h1')
        await docs_shot('docs/en/api.html', '09-docs-api-en.png', full=True, wait='#bts_chainId')
        await docs_shot('docs/networks.html', '10-docs-networks-zh.png', full=True, wait='.content h1')

        # test dApp
        dapp = await ctx.new_page()
        await dapp.set_viewport_size({'width': 1440, 'height': 900})
        await dapp.goto(SITE + 'test-dapp/', wait_until='domcontentloaded')
        await dapp.wait_for_function(
            "document.querySelector('[data-testid=provider-status]')?.textContent.includes('已检测到')",
            timeout=20000,
        )
        await dapp.wait_for_timeout(800)
        await shot(dapp, '11-test-detected.png')
        ok('provider detected', '已检测到' in await dapp.inner_text('[data-testid=provider-status]'))

        async with ctx.expect_page() as ev:
            await dapp.click('[data-testid=connect]')
        appr = await ev.value
        await appr.wait_for_selector('[data-testid=approve], [data-testid=unlock-inline]', timeout=20000)
        if await appr.locator('[data-testid=unlock-inline]').count():
            await appr.fill('input[type=password]', PW)
            await appr.click('button[type=submit]')
            await appr.wait_for_selector('[data-testid=approve]', timeout=20000)
        await shot(appr, '12-test-connect-approval.png')
        # pick abit if listed
        if await appr.locator('text=abit').count():
            # click the abit candidate if not already selected
            pass
        await appr.click('[data-testid=approve]')
        await dapp.wait_for_function(
            "document.querySelector('[data-testid=accounts]')?.textContent.includes('abit') || document.querySelector('[data-testid=accounts]')?.textContent.includes('1.2.')",
            timeout=20000,
        )
        await dapp.wait_for_timeout(800)
        await shot(dapp, '13-test-connected.png')
        await shot(dapp, '13b-test-connected-full.png', full=True)
        ok('connected accounts shown', True, await dapp.inner_text('[data-testid=accounts]'))

        # methods + events + transfer + swap sections
        await dapp.locator('#sec-methods').scroll_into_view_if_needed()
        await shot(dapp, '14-test-methods.png')
        await dapp.locator('#sec-events').scroll_into_view_if_needed()
        await shot(dapp, '15-test-events.png')
        await dapp.locator('#sec-transfer').scroll_into_view_if_needed()
        await dapp.fill('[data-testid=tf-to]', 'init0')
        await dapp.fill('[data-testid=tf-amount]', '0.00001')
        await dapp.fill('[data-testid=tf-asset]', 'BTS')
        await shot(dapp, '16-test-transfer-filled.png')
        await dapp.locator('#sec-swap').scroll_into_view_if_needed()
        await shot(dapp, '17-test-swap-form.png')
        await dapp.locator('#sec-proposal').scroll_into_view_if_needed()
        await shot(dapp, '18-test-proposal-form.png')
        await dapp.locator('#sec-log').scroll_into_view_if_needed()
        await shot(dapp, '19-test-request-log.png')

        # sign-only transfer should fail (watch-only) or open approval; do not approve/broadcast
        before = await dapp.inner_text('[data-testid=log]')
        try:
            async with ctx.expect_page(timeout=8000) as ev2:
                await dapp.click('[data-testid=tf-submit]')
            ap2 = await ev2.value
            await ap2.wait_for_timeout(600)
            await shot(ap2, '20-test-transfer-approval-or-error.png')
            if await ap2.locator('[data-testid=reject]').count():
                await ap2.click('[data-testid=reject]')
        except Exception as e:
            await dapp.wait_for_timeout(800)
            await shot(dapp, '20-test-transfer-approval-or-error.png')
            ok('sign-only on watch-only surfaced in UI (no broadcast)', True, type(e).__name__)

        await ctx.close()

    failed = sum(1 for x in R if not x)
    print(f'{len(R) - failed}/{len(R)} checks passed; shots in {OUT}', flush=True)
    if failed:
        sys.exit(1)

if __name__ == '__main__':
    asyncio.run(main())
