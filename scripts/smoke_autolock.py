"""
Headless e2e for the auto-lock: the unlocked state survives the MV3 service worker being stopped, lasts for the
configured idle period measured from the last activity, and locks reliably once the deadline passes.
NEVER broadcasts. Needs network (account lookup on the public mainnet node, like smoke-dapp.py).
Usage: npm run build:smoke && python3 scripts/smoke_autolock.py [dist-smoke]
The "short deadline" is set by writing storage.session.lockDeadline (+ the alarm) from the worker console.
"""
import asyncio, os, sys, tempfile, threading, http.server, socketserver, functools, json, time
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_onboarding import wait_onboarding_tab, onboard_create

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXT = os.path.join(ROOT, sys.argv[1] if len(sys.argv) > 1 else 'dist-smoke')
SITE = os.path.join(ROOT, 'examples', 'dapp-test')
PW = 'smoke-test-password-123'
TEST_WIF = '5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3'  # public example WIF, not a real account key
results = []

def ok(name, cond, detail=''):
    results.append((name, bool(cond)))
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

async def main():
    srv = socketserver.TCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=SITE)); port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(tempfile.mkdtemp(), channel='chromium', headless=True,
            args=[f'--disable-extensions-except={EXT}', f'--load-extension={EXT}'], viewport={'width': 1200, 'height': 900})
        sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
        ext_id = sw.url.split('/')[2]
        ob = await wait_onboarding_tab(ctx)
        await onboard_create(ob, PW)
        await ob.close()
        popup = await ctx.new_page(); await popup.set_viewport_size({'width': 360, 'height': 600})
        await popup.goto(f'chrome-extension://{ext_id}/popup.html')
        await popup.click('[data-testid=home-add-account]')
        await popup.click('[data-testid=tab-watch]')
        await popup.fill('[data-testid=imp-name]', 'committee-account')
        await popup.click('[data-testid=imp-submit]')
        await popup.wait_for_selector('[data-testid=balances] li', timeout=45000)
        r = await popup.evaluate("(wif) => chrome.runtime.sendMessage({type:'debugImportUnchecked', name:'committee-account', wif, memo:true})", TEST_WIF)
        ok('wallet ready', r and r.get('ok'), str(r)[:100])

        dapp = await ctx.new_page()
        await dapp.goto(f'http://localhost:{port}/index.html')
        await dapp.wait_for_function("document.querySelector('[data-testid=provider-status]').textContent.includes('已检测到')", timeout=10000)
        async with ctx.expect_page() as pinfo:
            await dapp.click('[data-testid=connect]')
        appr = await pinfo.value
        await appr.click('[data-testid=approve]')
        await dapp.wait_for_function("document.querySelector('[data-testid=accounts]').textContent.includes('1.2.0')", timeout=15000)
        ok('dApp connected', True)

        accounts = lambda: dapp.evaluate("window.bitshares.request({method:'bts_accounts'}).then(a => a.map(x => x.id))")
        sess = lambda: popup.evaluate("chrome.storage.session.get(null)")
        now_ms = lambda: popup.evaluate("Date.now()")
        MIN = 60_000

        st = await sess()
        d0 = st.get('lockDeadline', 0)
        ok('unlocked: session key + deadline in storage.session, password not stored', 'vaultKey' in st and PW not in json.dumps(st))
        ok('deadline ~15 min from now (default)', abs(d0 - (await now_ms()) - 15 * MIN) < 30_000, f'{(d0 - await now_ms()) / MIN:.2f} min')
        alarm = await popup.evaluate("chrome.alarms.get('bts-autolock')")
        ok('alarm armed for the deadline', alarm and abs(alarm['scheduledTime'] - d0) < 2000, str(alarm))

        # ---- stop the service worker (what Chrome does after ~30 s idle) ----
        cdp = await ctx.new_cdp_session(popup)
        await cdp.send('ServiceWorker.enable')
        await asyncio.sleep(0.5)
        stopped_ok = False
        for _ in range(3):
            await cdp.send('ServiceWorker.stopAllWorkers')
            await asyncio.sleep(1.5)
            if not [w for w in ctx.service_workers if w.url.startswith(f'chrome-extension://{ext_id}/') and False]:
                pass
            # a stopped worker no longer answers evaluate on the old handle; verify via a context-free probe below
            try:
                await asyncio.wait_for(sw.evaluate("1"), 2)
            except Exception:
                stopped_ok = True
                break
        ok('service worker stopped via CDP (old handle is dead)', stopped_ok)
        # wake it with a dApp request: it must still be unlocked, with no password prompt
        pages_before = len(ctx.pages)
        accs = await accounts()
        ok('after worker restart: dApp bts_accounts still returns the account (unlocked)', accs == ['1.2.0'], str(accs))
        ok('no unlock prompt / extra window opened', len(ctx.pages) == pages_before)
        # sign-only request after restart: goes straight to the confirmation (no unlock screen)
        await dapp.fill('[data-testid=tf-to]', 'init0')
        await dapp.fill('[data-testid=tf-amount]', '0.00001')
        await dapp.fill('[data-testid=tf-asset]', 'BTS')
        await dapp.fill('[data-testid=tf-memo]', '')
        await cdp.send('ServiceWorker.stopAllWorkers'); await asyncio.sleep(1.5)
        async with ctx.expect_page(timeout=45000) as pinfo:
            await dapp.click('[data-testid=tf-submit]')
        appr = await pinfo.value
        sel = '[data-testid=confirm-summary], [data-testid=headline], [data-testid=op], [data-testid=risk-wall], [data-testid=unlock]'
        await appr.wait_for_selector(sel, timeout=30000)
        ok('sign request after another worker stop: confirmation shown, not the unlock screen', await appr.locator('[data-testid=unlock]').count() == 0 and 'init0' in await appr.inner_text('body'))
        # the approval window keeps the worker alive while it is open; wait > 30 s idle limit
        await asyncio.sleep(35)
        ok('approval window still alive & unlocked after 35 s (> worker idle limit)', not appr.is_closed() and await appr.locator('[data-testid=unlock]').count() == 0 and bool([1 for k in (await sess()) if k == 'vaultKey']))
        await appr.click('[data-testid=reject]')

        # ---- passive polling must not extend the deadline; real activity does ----
        d1 = (await sess())['lockDeadline']
        await popup.evaluate("chrome.runtime.sendMessage({type:'getState', passive:true})")
        await popup.evaluate("chrome.runtime.sendMessage({type:'ping'})")
        ok('passive getState / ping do not move the deadline', (await sess())['lockDeadline'] == d1)
        # shorten the idle period to ~12 s for the rest of the test
        short = (await now_ms()) + 12_000
        await popup.evaluate("(t) => chrome.storage.session.set({lockDeadline: t}).then(() => chrome.alarms.create('bts-autolock', {when: t}))", short)
        await asyncio.sleep(7)
        await accounts()   # dApp request = activity -> back to ~15 min
        d2 = (await sess())['lockDeadline']
        ok('a dApp request restarts the idle period (deadline back to ~15 min)', abs(d2 - (await now_ms()) - 15 * MIN) < 30_000, f'{(d2 - await now_ms()) / MIN:.2f} min')

        # ---- deadline reached (worker alive): alarm locks, the connected dApp is told ----
        await dapp.evaluate("window.__lockSeen = false, window.bitshares.on('lock', () => { window.__lockSeen = true; }), true")
        await accounts()   # opens a fresh port to the (restarted) worker
        short = (await now_ms()) + 6_000
        await popup.evaluate("(t) => chrome.storage.session.set({lockDeadline: t}).then(() => chrome.alarms.create('bts-autolock', {when: t}))", short)
        for _ in range(60):
            if 'vaultKey' not in await sess(): break
            await asyncio.sleep(0.5)
        ok('alarm locked at the deadline (session wiped)', 'vaultKey' not in await sess() and 'lockDeadline' not in await sess())
        await asyncio.sleep(1)
        ok('connected dApp got the lock event', await dapp.evaluate("window.__lockSeen"))
        ok('locked: bts_accounts is empty', await accounts() == [])
        await popup.goto(f'chrome-extension://{ext_id}/popup.html')
        await popup.wait_for_selector('[data-testid=unlock]', timeout=15000)
        ok('popup shows the unlock screen', True)

        # ---- deadline reached while the worker is stopped: the alarm wakes it and it locks ----
        await popup.fill('[data-testid=unlock-pw]', PW); await popup.click('[data-testid=unlock-submit]')
        await popup.wait_for_selector('[data-testid=balances] li', timeout=45000)
        ok('unlock again', 'vaultKey' in await sess())
        short = (await now_ms()) + 6_000
        await popup.evaluate("(t) => chrome.storage.session.set({lockDeadline: t}).then(() => chrome.alarms.create('bts-autolock', {when: t}))", short)
        await cdp.send('ServiceWorker.stopAllWorkers')
        for _ in range(60):
            if 'vaultKey' not in await sess(): break
            await asyncio.sleep(0.5)
        ok('worker stopped at the deadline: alarm woke it and it locked', 'vaultKey' not in await sess() and 'lockDeadline' not in await sess())
        await popup.goto(f'chrome-extension://{ext_id}/popup.html')
        await popup.wait_for_selector('[data-testid=unlock]', timeout=15000)

        # ---- missed alarm: deadline passes while the alarm is gone; the first wake still locks ----
        await popup.fill('[data-testid=unlock-pw]', PW); await popup.click('[data-testid=unlock-submit]')
        await popup.wait_for_selector('[data-testid=balances] li', timeout=45000)
        ok('unlock works again', 'vaultKey' in await sess())
        short = (await now_ms()) + 3_000
        await popup.evaluate("(t) => chrome.storage.session.set({lockDeadline: t}).then(() => chrome.alarms.clear('bts-autolock'))", short)
        await cdp.send('ServiceWorker.stopAllWorkers'); await asyncio.sleep(5)
        # the worker is woken by an ordinary request (no alarm involved)
        r = await popup.evaluate("chrome.runtime.sendMessage({type:'getState', passive:true})")
        ok('missed alarm: first request after the deadline sees a locked wallet', r['ok'] and r['result']['unlocked'] is False, str(r)[:120])
        ok('missed alarm: session wiped', 'vaultKey' not in await sess())
        await ctx.close()
    srv.shutdown()
    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} checks passed')
    sys.exit(1 if failed else 0)

asyncio.run(main())
