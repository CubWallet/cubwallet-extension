"""
Headless smoke test for examples/dapp-test against the dist-smoke build.
NEVER broadcasts: only sign-only mode is used, and the transfer approval is rejected.
Usage: npm run build:smoke && python3 scripts/smoke-dapp.py [dist-smoke]
"""
import asyncio, os, sys, tempfile, threading, http.server, socketserver, functools
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_onboarding import wait_onboarding_tab, onboard_create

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

async def wait_sign_approval(page, name=None, timeout=30000):
    """Wait until the sign approval has rendered (summary card, high-risk wall, or legacy op card)."""
    sel = '[data-testid=risk-wall], [data-testid=confirm-summary], [data-testid=headline], [data-testid=op]'
    if name:
        sel = f'[data-testid=risk-wall], [data-testid=confirm-summary], [data-testid=headline], [data-testid=op][data-op={name}]'
    await page.wait_for_selector(sel, timeout=timeout)
    return page

async def open_details(page):
    """Expand the collapsed details / raw-data section when present."""
    btn = page.locator('[data-testid=details-toggle]')
    if await btn.count() and await page.locator('[data-testid=details-body]').count() == 0:
        await btn.click()
        await page.wait_for_selector('[data-testid=details-body], [data-testid=op]', timeout=5000)


async def reveal_high_risk_details(page, password=None):
    """If the high-risk wall is up, type the account name (and owner password if shown) so details render."""
    if await page.locator('[data-testid=risk-wall]').count() == 0:
        return
    ph = await page.get_attribute('[data-testid=ack]', 'placeholder')
    if ph:
        await page.fill('[data-testid=ack]', ph)
    if password and await page.locator('[data-testid=owner-pw]').count():
        await page.fill('[data-testid=owner-pw]', password)
    await page.wait_for_selector('[data-testid=op], [data-testid=nested-op], [data-testid=confirm-summary], [data-testid=headline]', timeout=15000)

async def reject_or_close(page):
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
        ok('wallet ready (smoke key attached to committee-account)', r and r.get('ok'), str(r)[:100])
        await popup.evaluate("chrome.runtime.sendMessage({type:'updatePreferences', prefs:{language:'zh'}})")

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
        ok('transfer/order/json each have sign-only and sign-and-broadcast buttons',
           await dapp.locator('[data-testid=tf-submit]').count() == 1 and await dapp.locator('[data-testid=tf-broadcast]').count() == 1
           and await dapp.locator('[data-testid=order-broadcast]').count() == 1 and await dapp.locator('[data-testid=anyop-broadcast]').count() == 1)
        try:
            await dapp.wait_for_function("document.querySelector('[data-testid=node-url]').textContent.includes('api.bitshares.dev')", timeout=15000)
        except Exception:
            pass
        ok('query node is api.bitshares.dev', 'api.bitshares.dev' in await dapp.inner_text('[data-testid=node-url]'), await dapp.inner_text('[data-testid=node-url]'))

        # sign-only transfer: name + symbol resolved via public node, then reject in approval window
        await dapp.fill('[data-testid=tf-to]', 'init0')
        await dapp.fill('[data-testid=tf-amount]', '0.00001')
        await dapp.fill('[data-testid=tf-asset]', 'BTS')
        await dapp.fill('[data-testid=tf-memo]', 'smoke memo 你好')
        async with ctx.expect_page(timeout=45000) as pinfo:
            await dapp.click('[data-testid=tf-submit]')
        appr = await pinfo.value
        await appr.set_viewport_size({'width': 400, 'height': 680})
        await wait_sign_approval(appr)
        await open_details(appr)
        logtxt = await dapp.inner_text('[data-testid=log]')
        import re
        ok('name/asset resolved via public node (init0 → 1.2.x, 0.00001 BTS → 1)', re.search(r'收款 init0 → 1\.2\.\d+;0\.00001 BTS \(1\.3\.0, 精度 5\) → 1\b', logtxt), [l for l in logtxt.splitlines() if '解析' in l][:1])
        body = await appr.inner_text('body')
        ok('transfer reaches approval window (decoded: init0, 0.00001 BTS, sign-only)', 'init0' in body and '0.00001 BTS' in body)
        ok('plaintext memo encrypted in wallet and shown decrypted in approval', 'smoke memo 你好' in body)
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
            await wait_sign_approval(appr)
            await open_details(appr)
            ok(f'{label} form reaches approval window', label in await appr.inner_text('body'))
            n = (await dapp.inner_text('[data-testid=log]')).count('用户拒绝了请求')
            await appr.click('[data-testid=reject]')
            await dapp.wait_for_function(f"document.querySelector('[data-testid=log]').textContent.split('用户拒绝了请求').length - 1 > {n}", timeout=15000)

        # ---- any-op panel ----
        n_ops = await dapp.locator('[data-testid=anyop-select] option').count()
        ok('any-op dropdown lists all 78 ops', n_ops == 78, str(n_ops))

        async def anyop(name, edit=None):
            await dapp.select_option('[data-testid=anyop-select]', name)
            if edit:
                await dapp.evaluate(edit)
            return await dapp.inner_text('[data-testid=log]')

        def rejected_count(t): return t.count('用户拒绝了请求')

        # virtual op: wallet must refuse without opening an approval window
        before = (await dapp.inner_text('[data-testid=log]')).count('失败')
        await anyop('fill_order')
        await dapp.click('[data-testid=anyop-submit]')
        await dapp.wait_for_function(f"document.querySelector('[data-testid=log]').textContent.split('失败').length - 1 > {before}", timeout=15000)
        last = (await dapp.inner_text('[data-testid=log]')).splitlines()
        ok('virtual op (fill_order) rejected by wallet', any('虚拟' in l or 'virtual' in l for l in last[:6]), [l for l in last if '失败' in l][:1])

        # representative set: open approval, check Chinese summary + risk, reject
        reps = ['asset_update_issuer', 'htlc_create', 'liquidity_pool_exchange', 'credit_offer_create', 'custom_authority_create',
                'ticket_create', 'vesting_balance_create', 'committee_member_update_global_parameters', 'account_upgrade']
        for name in reps:
            await anyop(name)
            n = rejected_count(await dapp.inner_text('[data-testid=log]'))
            try:
                async with ctx.expect_page(timeout=45000) as pinfo:
                    await dapp.click('[data-testid=anyop-submit]', timeout=15000)
                appr = await pinfo.value
                await wait_sign_approval(appr, name)
                await open_details(appr)
                risk = await appr.inner_text('[data-testid=risk]') if await appr.locator('[data-testid=risk]').count() else ''
                summ = (await appr.inner_text('[data-testid=headline]')) if await appr.locator('[data-testid=headline]').count() else (await appr.inner_text('[data-testid=summary]') if await appr.locator('[data-testid=summary]').count() else await appr.inner_text('body'))
                extra = ''
                if name == 'asset_update_issuer':
                    extra = 'OWNER' in await appr.inner_text('body')
                    ok('asset_update_issuer flagged OWNER + high risk', extra and '高' in risk, risk)
                ok(f'any-op {name}: approval rendered', len(summ) > 2, f'{summ[:60]} | {risk}')
                await reject_or_close(appr)
                await dapp.wait_for_function(f"document.querySelector('[data-testid=log]').textContent.split('用户拒绝了请求').length - 1 > {n}", timeout=15000)
            except Exception as e:
                loghead = [l for l in (await dapp.inner_text('[data-testid=log]')).splitlines() if l.strip()][:4]
                ok(f'any-op {name}: approval rendered', False, ' | '.join(loghead)[:200] + ' ' + str(e)[:120])
                for pg in list(ctx.pages):
                    if pg is not dapp and pg is not popup and not pg.is_closed():
                        await reject_or_close(pg)

        # nested proposal: 2 nested ops, high risk, ack gate; sign-only (NOT broadcast) and check result
        await anyop('proposal_create')
        async with ctx.expect_page(timeout=45000) as pinfo:
            await dapp.click('[data-testid=anyop-submit]')
        appr = await pinfo.value
        await appr.set_viewport_size({'width': 420, 'height': 900})
        await wait_sign_approval(appr)
        ok('proposal risk = max(nested) = high', '高' in await appr.inner_text('[data-testid=risk]'))
        ok('approve disabled until high-risk ack', await appr.is_disabled('[data-testid=approve]'))
        await appr.screenshot(path=os.path.join(ROOT, 'screenshots-docs', 'approval-proposal.png'), full_page=True)
        await reveal_high_risk_details(appr, PW)
        nested = await appr.locator('[data-testid=nested-op]').evaluate_all('els => els.map(e => e.dataset.op)')
        ok('proposal_create shows nested ops', nested == ['transfer', 'account_update'], str(nested))
        ok('ack enables approve', await appr.is_enabled('[data-testid=approve]'))
        ok('proposal path is sign-only (wallet confirm, no broadcast)', '不广播' in await appr.inner_text('h1'))
        await appr.click('[data-testid=approve]')
        await dapp.wait_for_function("document.querySelector('[data-testid=log]').textContent.includes('签名结果')", timeout=20000)
        import json
        line = [l for l in (await dapp.inner_text('[data-testid=log]')).splitlines() if '签名结果: ' in l][-1]
        stx = json.loads(line.split('签名结果: ', 1)[1])
        prop = stx['operations'][0][1]
        nfees = [int(w['op'][1]['fee']['amount']) for w in prop['proposed_ops']]
        ok('sign-only proposal returns signed tx, nested fees filled by node', int(prop['fee']['amount']) > 0 and all(f > 0 for f in nfees) and len(stx['signatures']) == 1, f"fee {prop['fee']['amount']} nested {nfees}")

        # ---- per-op forms (section 6): every signable op's form must build a valid op that reaches approval ----
        names = await dapp.evaluate("window.BTS_OP_FORMS.ops.filter(o => !o.virtual).map(o => o.name)")
        virt = await dapp.evaluate("window.BTS_OP_FORMS.ops.filter(o => o.virtual).map(o => o.name)")
        ok('forms: 71 signable + 7 virtual in schema', len(names) == 71 and len(virt) == 7, f'{len(names)} + {len(virt)}')
        order = await dapp.evaluate("(() => { const by = Object.fromEntries(window.BTS_OP_FORMS.ops.map(o => [o.name, o.id])); return [...document.querySelectorAll('#op-forms details.opform')].map(d => by[d.dataset.op]); })()")
        ok('op forms are listed in BitShares op-id order', order == sorted(order) and len(order) == 78, str(order[:15]) + '...')
        notes = await dapp.evaluate("""(v) => v.every(n => { const d = document.getElementById('op-' + n); return d && d.querySelector('.note') && !d.querySelector('button'); })""", virt)
        ok('forms: virtual ops show read-only note, no submit button', notes)
        passed, failed_ops = 0, []
        for name in names:
            await dapp.evaluate("(n) => window.openOp(n)", name)
            btn = dapp.locator(f'[data-testid=form-sign-{name}]')
            await btn.wait_for(timeout=5000)
            n_rej = rejected_count(await dapp.inner_text('[data-testid=log]'))
            n_err = (await dapp.inner_text('[data-testid=log]')).count('错误') + (await dapp.inner_text('[data-testid=log]')).count('失败')
            pages_before = len(ctx.pages)
            await btn.click()
            appr = None
            for _ in range(300):
                if len(ctx.pages) > pages_before:
                    appr = ctx.pages[-1]; break
                t = await dapp.inner_text('[data-testid=log]')
                if t.count('错误') + t.count('失败') > n_err: break
                await asyncio.sleep(0.1)
            if not appr:
                first = [l for l in (await dapp.inner_text('[data-testid=log]')).splitlines() if '错误' in l or '失败' in l][:1]
                failed_ops.append((name, first[0][:200] if first else 'timeout'))
                continue
            try:
                await wait_sign_approval(appr, name)
                passed += 1
                await appr.click('[data-testid=reject]')
                await dapp.wait_for_function(f"document.querySelector('[data-testid=log]').textContent.split('用户拒绝了请求').length - 1 > {n_rej}", timeout=15000)
            except Exception as e:
                failed_ops.append((name, 'approval: ' + str(e)[:120]))
                try: await appr.close()
                except Exception: pass
        for n, why in failed_ops: print('   form failed:', n, '—', why)
        ok(f'forms: {passed}/{len(names)} op forms reach the approval window (all rejected)', passed == len(names), f'{passed} passed')
        has_bc = await dapp.evaluate("window.BTS_OP_FORMS.ops.filter(o => !o.virtual).every(o => !!document.querySelector('[data-testid=form-broadcast-' + o.name + ']'))")
        ok('every signable op form has a sign-and-broadcast button', has_bc)

        # proposal builder: add an inner op via the builder (reuses that op's form)
        await dapp.evaluate("(n) => window.openOp(n)", 'proposal_create')
        card = dapp.locator('#op-proposal_create')
        await card.locator('[data-testid=inner-op-select]').select_option('limit_order_cancel')
        await card.locator('button:has-text("添加内部操作")').click()
        await card.locator('[data-inner-op=limit_order_cancel] [data-field=order]').fill('1.7.42')
        n_rej = rejected_count(await dapp.inner_text('[data-testid=log]'))
        async with ctx.expect_page(timeout=45000) as pinfo:
            await card.locator('[data-testid=form-sign-proposal_create]').click()
        appr = await pinfo.value
        await wait_sign_approval(appr)
        await reveal_high_risk_details(appr, PW)
        nested = await appr.locator('[data-testid=nested-op]').evaluate_all('els => els.map(e => e.dataset.op)')
        ok('forms: proposal builder adds inner op from another op form', nested == ['transfer', 'account_update', 'limit_order_cancel'], str(nested))
        await reject_or_close(appr)
        await dapp.wait_for_function(f"document.querySelector('[data-testid=log]').textContent.split('用户拒绝了请求').length - 1 > {n_rej}", timeout=15000)

        # screenshot of the forms section with a couple of forms open
        await dapp.evaluate("""() => { document.querySelectorAll('details').forEach(d => d.open = false);
            window.openOp('transfer'); window.openOp('call_order_update'); window.openOp('account_update'); window.scrollTo(0, 0); }""")
        await dapp.wait_for_timeout(500)
        await dapp.locator('#sec-allops').screenshot(path=os.path.join(ROOT, 'screenshots-docs', 'dapp-forms.png'))

        # lock / unlock events
        await popup.bring_to_front(); await popup.reload(); await popup.wait_for_selector('[data-testid=menu]')
        await popup.click('[data-testid=menu]'); await popup.click('[data-testid=menu-lock]'); await popup.wait_for_selector('[data-testid=unlock]')
        await dapp.wait_for_function("document.querySelector('[data-testid=log]').textContent.includes('事件: lock')", timeout=10000)
        ok('lock event received', True)
        await popup.fill('[data-testid=unlock-pw]', PW); await popup.click('[data-testid=unlock-submit]')
        await dapp.wait_for_function("document.querySelector('[data-testid=log]').textContent.includes('事件: unlock')", timeout=15000)
        ok('unlock event received', True)

        await dapp.bring_to_front(); await dapp.wait_for_timeout(800)
        await dapp.screenshot(path=SHOT, full_page=True)
        after = os.path.join(ROOT, 'screenshots-docs', 'test-page-review', 'after')
        os.makedirs(after, exist_ok=True)
        await dapp.set_viewport_size({'width': 1280, 'height': 900})
        await dapp.evaluate("""() => {
          document.querySelectorAll('details.opform').forEach(d => d.open = false);
          window.openOp('liquidity_pool_exchange');
          window.scrollTo(0, 0);
        }""")
        await dapp.wait_for_timeout(400)
        await dapp.screenshot(path=os.path.join(after, '01-full-page.png'), full_page=True)
        await dapp.locator('#op-liquidity_pool_exchange').screenshot(path=os.path.join(after, '02-op-form-swap.png'))
        await dapp.locator('#sec-log').screenshot(path=os.path.join(after, '03-log-panel.png'))
        logtxt = await dapp.inner_text('[data-testid=log]')
        ok('nothing broadcast', 'bts_signAndBroadcast' not in logtxt and '已广播' not in logtxt)
        ok('no uncaught page errors', not errors, '; '.join(errors)[:200])
        await ctx.close(); srv.shutdown()
    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} checks passed'); sys.exit(1 if failed else 0)

asyncio.run(main())
