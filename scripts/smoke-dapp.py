"""
Headless smoke test for examples/dapp-test against the dist-smoke build.
NEVER broadcasts: only sign-only mode is used, and the transfer approval is rejected.
Usage: npm run build:smoke && python3 scripts/smoke-dapp.py [dist-smoke]
"""
import asyncio, os, sys, tempfile, threading, http.server, socketserver, functools
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXT = os.path.join(ROOT, sys.argv[1] if len(sys.argv) > 1 else 'dist-smoke')
SITE = os.path.join(ROOT, 'examples', 'dapp-test')
SHOT = os.path.join(ROOT, 'screenshots-docs', 'dapp-test.png')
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
        errors = []

        # wallet setup: create, add committee-account as watch-only, then attach test key (smoke-only hook)
        popup = await ctx.new_page(); await popup.set_viewport_size({'width': 360, 'height': 600})
        await popup.goto(f'chrome-extension://{ext_id}/popup.html')
        await popup.wait_for_selector('text=创建 BitShares 钱包')
        pw = popup.locator('input[type=password]'); await pw.nth(0).fill(PW); await pw.nth(1).fill(PW)
        await popup.click('text=创建钱包'); await popup.wait_for_selector('text=添加账户', timeout=60000)
        await popup.click('text=观察账户')
        await popup.fill('input[placeholder="例如 committee-account"]', 'committee-account')
        await popup.click('button.primary:has-text("添加")')
        await popup.wait_for_selector('[data-testid=balances] li', timeout=45000)
        r = await popup.evaluate("(wif) => chrome.runtime.sendMessage({type:'debugImportUnchecked', name:'committee-account', wif})", TEST_WIF)
        ok('wallet ready (smoke key attached to committee-account)', r and r.get('ok'), str(r)[:100])

        # dApp page
        dapp = await ctx.new_page()
        dapp.on('pageerror', lambda e: errors.append(str(e)))
        await dapp.goto(f'http://localhost:{port}/index.html')
        await dapp.wait_for_function("document.querySelector('[data-testid=provider-status]').textContent.includes('已检测到')", timeout=10000)
        ok('page loads and detects window.bitshares', True)
        await dapp.wait_for_function("document.querySelector('[data-testid=chain-id]').textContent.startsWith('4018d784')", timeout=10000)
        ok('chainId/network shown', 'mainnet' in await dapp.inner_text('[data-testid=network]'), await dapp.inner_text('[data-testid=network]'))

        async with ctx.expect_page() as pinfo:
            await dapp.click('[data-testid=connect]')
        appr = await pinfo.value
        await appr.wait_for_selector('text=连接请求')
        ok('connect opens approval window with page origin', (await appr.inner_text('[data-testid=origin]')) == f'http://localhost:{port}')
        await appr.click('[data-testid=approve]')
        await dapp.wait_for_function("document.querySelector('[data-testid=accounts]').textContent.includes('1.2.0')", timeout=15000)
        ok('authorized accounts shown', True, await dapp.inner_text('[data-testid=accounts]'))
        ok('sign-only mode is the default', await dapp.is_checked('[data-testid=mode-sign]'))

        # sign-only transfer: name + symbol resolved via public node, then reject in approval window
        await dapp.fill('[data-testid=tf-to]', 'init0')
        await dapp.fill('[data-testid=tf-amount]', '0.00001')
        await dapp.fill('[data-testid=tf-asset]', 'BTS')
        async with ctx.expect_page(timeout=45000) as pinfo:
            await dapp.click('[data-testid=tf-submit]')
        appr = await pinfo.value
        await appr.set_viewport_size({'width': 400, 'height': 680})
        await appr.wait_for_selector('[data-testid=op]', timeout=30000)
        logtxt = await dapp.inner_text('[data-testid=log]')
        import re
        ok('name/asset resolved via public node (init0 → 1.2.x, 0.00001 BTS → 1)', re.search(r'收款 init0 → 1\.2\.\d+;0\.00001 BTS \(1\.3\.0, 精度 5\) → 1\b', logtxt), [l for l in logtxt.splitlines() if '解析' in l][:1])
        body = await appr.inner_text('body')
        ok('transfer reaches approval window (decoded: init0, 0.00001 BTS, sign-only)', 'init0' in body and '0.00001 BTS' in body)
        await appr.click('[data-testid=reject]')
        await dapp.wait_for_function("document.querySelector('[data-testid=log]').textContent.includes('用户拒绝了请求')", timeout=15000)
        ok('reject returns error to dApp log', True)

        # limit order + cancel forms: sign-only, reach approval, reject
        for form, fill, label in [
            ('#form-order', {'sellAmount': '1', 'sellAsset': 'BTS', 'recvAmount': '0.01', 'recvAsset': 'CNY'}, '挂单'),
            ('#form-cancel', {'order': '1.7.1'}, '撤单'),
        ]:
            for k, v in fill.items(): await dapp.fill(f'{form} [name={k}]', v)
            async with ctx.expect_page(timeout=45000) as pinfo:
                await dapp.click(f'{form} button[type=submit]')
            appr = await pinfo.value
            await appr.wait_for_selector('[data-testid=op]', timeout=30000)
            ok(f'{label} form reaches approval window', label in await appr.inner_text('body'))
            n = (await dapp.inner_text('[data-testid=log]')).count('用户拒绝了请求')
            await appr.click('[data-testid=reject]')
            await dapp.wait_for_function(f"document.querySelector('[data-testid=log]').textContent.split('用户拒绝了请求').length - 1 > {n}", timeout=15000)

        # lock / unlock events
        await popup.bring_to_front(); await popup.reload(); await popup.wait_for_selector('header >> text=锁定')
        await popup.click('header >> text=锁定'); await popup.wait_for_selector('text=解锁钱包')
        await dapp.wait_for_function("document.querySelector('[data-testid=log]').textContent.includes('事件: lock')", timeout=10000)
        ok('lock event received', True)
        await popup.locator('input[type=password]').fill(PW); await popup.click('button:has-text("解锁")')
        await dapp.wait_for_function("document.querySelector('[data-testid=log]').textContent.includes('事件: unlock')", timeout=15000)
        ok('unlock event received', True)

        await dapp.bring_to_front(); await dapp.wait_for_timeout(800)
        await dapp.screenshot(path=SHOT, full_page=True)
        logtxt = await dapp.inner_text('[data-testid=log]')
        ok('nothing broadcast', 'bts_signAndBroadcast' not in logtxt and '已广播' not in logtxt)
        ok('no uncaught page errors', not errors, '; '.join(errors)[:200])
        await ctx.close(); srv.shutdown()
    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} checks passed'); sys.exit(1 if failed else 0)

asyncio.run(main())
