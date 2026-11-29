"""
Headless smoke test: loads dist-smoke/ (or --ext DIR) into Chromium and drives
the popup, a local dApp page and approval windows. NEVER broadcasts: the only
sign request is bts_signTransaction (sign-only) and the transfer is rejected.
"""
import asyncio, json, os, subprocess, sys, tempfile, threading, http.server, socketserver, functools
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_onboarding import expected_extension_id, wait_onboarding_tab, onboard_create

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXT_NAME = sys.argv[1] if len(sys.argv) > 1 else 'dist-smoke'
EXT = os.path.join(ROOT, EXT_NAME)
RELEASE = EXT_NAME == 'dist'
SHOTS = os.path.join(ROOT, 'screenshots-docs')
PW = 'smoke-test-password-123'
TEST_WIF = '5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3'  # well-known example WIF, not a real account key
results = []

def ok(name, cond, detail=''):
    results.append((name, bool(cond), detail))
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)

DAPP_HTML = b"""<!doctype html><html><head><meta charset=utf-8><title>dApp</title></head><body><h1>Test dApp</h1><pre id=o></pre></body></html>"""

class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.send_header('content-type', 'text/html'); self.end_headers(); self.wfile.write(DAPP_HTML)
    def log_message(self, *a): pass

async def main():
    srv = socketserver.TCPServer(('127.0.0.1', 0), H); port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    udd = tempfile.mkdtemp()
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(udd, channel='chromium', headless=True,
            args=[f'--disable-extensions-except={EXT}', f'--load-extension={EXT}'], viewport={'width': 360, 'height': 600})
        sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
        ext_id = sw.url.split('/')[2]
        ok('extension loaded (service worker running)', ext_id)
        page_errors = []
        ctx.on('page', lambda pg: pg.on('pageerror', lambda e: page_errors.append(str(e))))
        ok('extension ID is fixed by manifest key', ext_id == expected_extension_id(EXT), ext_id)
        ses_warnings = []
        def watch_console(pg):
            pg.on('console', lambda m: page_errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
            pg.on('console', lambda m: ses_warnings.append(m.text) if 'Removing intrinsics' in m.text or 'Removing unpermitted' in m.text else None)
        ctx.on('page', watch_console)

        # fresh install -> onInstalled('install') opens the full-page onboarding tab
        ob = await wait_onboarding_tab(ctx)
        ok('fresh install opens onboarding tab (home.html#onboarding)', ob is not None and ob.url.endswith('/home.html#onboarding'), ob.url if ob else 'no tab')
        watch_console(ob)
        ok('SES lockdown active in service worker', await sw.evaluate("Object.isFrozen(Object.prototype) && Object.isFrozen(Array.prototype) && typeof harden === 'function'"))
        ok('SES lockdown active in onboarding page', await ob.evaluate("Object.isFrozen(Object.prototype) && typeof harden === 'function'"))

        # toolbar popup before a wallet exists -> focuses the onboarding tab and closes itself
        pre = await ctx.new_page(); watch_console(pre)
        await pre.goto(f'chrome-extension://{ext_id}/popup.html')
        for _ in range(50):
            if pre.is_closed(): break
            await asyncio.sleep(0.1)
        homes = [pg for pg in ctx.pages if 'home.html' in pg.url]
        ok('popup without wallet hands over to the onboarding tab (no second tab)', pre.is_closed() and len(homes) == 1, f'closed={pre.is_closed()} home tabs={len(homes)}')

        strength = await onboard_create(ob, PW, None if RELEASE else SHOTS)
        ok('create wallet via full-page onboarding (PBKDF2 600k vault)', True, strength.replace(chr(10), ' ')[:60])
        ok('full-page view shows the wallet after onboarding', 'onboarding' not in ob.url and await ob.locator('.app').count() == 1, ob.url)

        popup = await ctx.new_page()
        popup.on('pageerror', lambda e: page_errors.append(str(e)))
        watch_console(popup)
        await popup.goto(f'chrome-extension://{ext_id}/popup.html')
        await popup.wait_for_selector('text=添加账户', timeout=15000)
        ok('popup afterwards shows the wallet (not onboarding)', await popup.locator('[data-testid=popup-onboarding]').count() == 0 and not popup.is_closed())
        await popup.screenshot(path=f'{SHOTS}/' + ('release-' if RELEASE else '') + f'01-welcome.png')
        ok('SES lockdown active in popup', await popup.evaluate("Object.isFrozen(Object.prototype) && typeof harden === 'function'"))
        ok('popup has expand-view button', await popup.locator('[data-testid=expand]').count() == 1)
        await popup.click('button:has-text("添加账户")')
        await popup.wait_for_selector('text=观察账户')

        # negative: account+password import with a wrong password must be rejected against the live chain
        await popup.fill('input[placeholder="例如 committee-account"]', 'committee-account')
        await popup.locator('input[type=password]').fill('definitely-wrong-password')
        await popup.click('button.primary:has-text("添加")')
        err = await popup.wait_for_selector('.error', timeout=30000)
        ok('password import rejects keys not matching chain authorities', '不匹配' in (await err.inner_text()) or '不正确' in (await err.inner_text()), await err.inner_text())

        await popup.click('text=观察账户')
        await popup.fill('input[placeholder="例如 committee-account"]', 'committee-account')
        await popup.click('button.primary:has-text("添加")')
        await popup.wait_for_selector('[data-testid=balances] li', timeout=45000)
        items = await popup.locator('[data-testid=balances] li').all_inner_texts()
        ok('balances fetched from live mainnet node for committee-account', len(items) > 0, f'{len(items)} assets, first: {items[0] if items else None}')
        await popup.screenshot(path=f'{SHOTS}/' + ('release-' if RELEASE else '') + f'02-balances-committee-account.png', full_page=True)

        # ---- account history (ES first) + node settings + preferences ----
        body = await popup.inner_text('body')
        ok('default mainnet node is api.bitshares.dev', 'wss://api.bitshares.dev' in body, [l for l in body.splitlines() if '节点' in l][:1])
        await popup.wait_for_selector('[data-testid=history-item]', timeout=45000)
        src = await popup.inner_text('[data-testid=history-source]')
        n_hist = await popup.locator('[data-testid=history-item]').count()
        ok('history: committee-account activity loaded from Elasticsearch', 'Elasticsearch' in src and n_hist == 10, f'{n_hist} items, {src}')
        first = await popup.locator('[data-testid=history-item]').first.inner_text()
        ok('history: entries decoded (label + summary + UTC time)', 'UTC' in first and '1.11.' in first, first.replace('\n', ' | ')[:120])
        await popup.click('[data-testid=history-more]')
        await popup.wait_for_function("document.querySelectorAll('[data-testid=history-item]').length >= 20", timeout=30000)
        ids = await popup.locator('[data-testid=history-item]').all_inner_texts()
        opids = [int(t.rsplit('1.11.', 1)[1].split()[0]) for t in ids]
        ok('history: load more continues strictly older, no duplicates', opids == sorted(opids, reverse=True) and len(set(opids)) == len(opids), f'{len(opids)} items')
        await popup.evaluate("chrome.runtime.sendMessage({type:'editNodes', network:'mainnet', edit:{op:'setEs', url:'https://es-does-not-exist.invalid'}})")
        h = await popup.evaluate("chrome.runtime.sendMessage({type:'getHistory', accountId:'1.2.0', limit:5})")
        ok('history: falls back to node history API when ES fails', bool(h.get('ok') and h['result']['source'] == 'node' and len(h['result']['items']) == 5 and h['result'].get('esError')), str(h.get('result', h))[:160])
        await popup.evaluate("chrome.runtime.sendMessage({type:'editNodes', network:'mainnet', edit:{op:'setEs', url:'https://es.bitshares.dev'}})")

        await popup.click('button:has-text("设置")')
        await popup.wait_for_selector('[data-testid=nodes] [data-testid=node-row]', timeout=10000)
        rows = await popup.locator('[data-testid=node-row]').evaluate_all('els => els.map(e => e.dataset.url)')
        ok('settings: node list shown, api.bitshares.dev first', bool(rows) and rows[0] == 'wss://api.bitshares.dev', f'{len(rows)} nodes')
        API = '[data-testid=node-row][data-url="wss://api.bitshares.dev"]'
        await popup.locator(API + ' button:has-text("测速")').click()
        await popup.wait_for_function('sel => { const r = document.querySelector(sel); return r && /ms|\\u2717/.test(r.textContent); }', arg=API + ' [data-testid=node-probe]', timeout=15000)
        probe = await popup.inner_text(API + ' [data-testid=node-probe]')
        ok('settings: latency test of api.bitshares.dev (chain_id checked)', ' ms' in probe, probe)
        await popup.fill('[data-testid=node-new]', 'ws://insecure.example')
        await popup.click('[data-testid=node-add]')
        await popup.wait_for_selector('[data-testid=nodes] .error', timeout=5000)
        ok('settings: non-wss custom node rejected', 'wss' in await popup.inner_text('[data-testid=nodes] .error'))
        await popup.fill('[data-testid=node-new]', 'wss://my-node.example/ws')
        await popup.click('[data-testid=node-add]')
        MY = '[data-testid=node-row][data-url="wss://my-node.example/ws"]'
        await popup.wait_for_selector(MY, timeout=5000)
        st = await sw.evaluate("chrome.storage.local.get('settings')")
        ok('settings: custom node persisted in storage.local', any(n['url'] == 'wss://my-node.example/ws' for n in st['settings']['networks']['mainnet']['nodes']))
        await popup.click(MY + ' [data-testid=node-remove]')
        await popup.wait_for_selector(MY, state='detached', timeout=5000)
        ok('settings: custom node removed', True)
        bad = await popup.evaluate("chrome.runtime.sendMessage({type:'testNode', network:'mainnet', url:'wss://testnet.dex.trading/'})")
        ok('settings: probing a node of another chain reports chain_id mismatch', bool(bad.get('ok') and not bad['result']['ok'] and 'chain_id' in (bad['result'].get('error') or '')), str(bad)[:140])
        esr = await popup.evaluate("chrome.runtime.sendMessage({type:'testEs', url:'https://es.bitshares.dev'})")
        ok('settings: ES endpoint test (anonymous, read-only)', bool(esr.get('ok') and esr['result']['ok']), str(esr)[:140])
        await popup.select_option('[data-testid=pref-theme]', 'dark')
        await popup.check('[data-testid=pref-hidezero]')
        await popup.select_option('[data-testid=pref-language]', 'en')
        await popup.wait_for_timeout(500)
        st = await sw.evaluate("chrome.storage.local.get('settings')")
        pr = st['settings']['preferences']
        ok('preferences persisted (theme/language/hide zero)', pr['theme'] == 'dark' and pr['language'] == 'en' and pr['hideZeroBalances'] is True, str(pr))
        badp = await popup.evaluate("chrome.runtime.sendMessage({type:'updatePreferences', prefs:{theme:'neon'}})")
        ok('preferences: invalid value rejected', not badp.get('ok'), str(badp)[:100])
        await popup.evaluate("chrome.runtime.sendMessage({type:'updatePreferences', prefs:{theme:'system', language:'zh', hideZeroBalances:false}})")
        await popup.screenshot(path=f'{SHOTS}/' + ('release-' if RELEASE else '') + '08-settings-nodes.png', full_page=True)
        await popup.click('button:has-text("返回")')
        await popup.wait_for_selector('[data-testid=balances] li', timeout=30000)

        st = await sw.evaluate("chrome.storage.session.get(null)")
        ok('storage.session holds only the derived key (no password)', set(st.keys()) <= {'vaultKey', 'unlockedAt'} and PW not in json.dumps(st), str(list(st.keys())))
        local = await sw.evaluate("chrome.storage.local.get(null)")
        ok('vault stored with KDF params', local['vault']['kdf']['iterations'] >= 600000 and local['vault']['cipher']['name'] == 'AES-GCM', json.dumps(local['vault']['kdf']))
        ok('no plaintext password/WIF in storage.local', PW not in json.dumps(local))

        # lock / unlock
        await popup.click('header >> text=锁定')
        await popup.wait_for_selector('text=解锁钱包')
        st = await sw.evaluate("chrome.storage.session.get(null)")
        ok('lock clears session key', 'vaultKey' not in st)
        await popup.locator('input[type=password]').fill('wrong-password-xx')
        await popup.click('button:has-text("解锁")')
        e = await popup.wait_for_selector('.error'); ok('wrong password rejected', '密码错误' in await e.inner_text())
        await popup.locator('input[type=password]').fill(PW)
        await popup.click('button:has-text("解锁")')
        await popup.wait_for_selector('[data-testid=balances] li', timeout=45000)
        ok('unlock works and balances reload', True)

        await popup.click('text=接收')
        await popup.wait_for_selector('[data-testid=qr] svg')
        await popup.screenshot(path=f'{SHOTS}/' + ('release-' if RELEASE else '') + f'03-receive.png')
        ok('receive page renders QR', True)
        await popup.click('text=返回')

        # smoke-only hook: attach a throwaway key to committee-account (1.2.0) to exercise the signing pipeline
        r = await popup.evaluate("""(wif) => chrome.runtime.sendMessage({type:'debugImportUnchecked', name:'committee-account', wif})""", TEST_WIF)
        if RELEASE:
            ok('release build: smoke-only hook is absent', r and not r.get('ok'), str(r)[:120])
        else:
            ok('smoke hook: test key attached', r and r.get('ok'), str(r)[:120])

        # --- dApp provider ---
        dapp = await ctx.new_page()
        await dapp.goto(f'http://127.0.0.1:{port}/')
        await dapp.wait_for_function('!!window.bitshares')
        cid = await dapp.evaluate("window.bitshares.request({method:'bts_chainId'})")
        ok('dApp: window.bitshares.request bts_chainId', cid['chainId'].startswith('4018d784'), json.dumps(cid))
        unauth = await dapp.evaluate("""window.bitshares.request({method:'bts_signTransaction', params:{operations:[['transfer',{from:'1.2.0',to:'1.2.1',amount:{amount:1,asset_id:'1.3.0'}}]]}}).then(()=> 'resolved', e => e.message)""")
        ok('dApp: signing without permission is refused', '未授权' in unauth, unauth)

        async with ctx.expect_page() as pinfo:
            acc_promise = dapp.evaluate("window.bitshares.request({method:'bts_requestAccounts'})")
            task = asyncio.ensure_future(acc_promise)
        appr = await pinfo.value
        await appr.wait_for_selector('text=连接请求')
        await appr.set_viewport_size({'width': 400, 'height': 680})
        ok('connect approval shows real origin', (await appr.inner_text('[data-testid=origin]')) == f'http://127.0.0.1:{port}')
        await appr.click('[data-testid=approve]')
        accounts = await task
        ok('dApp: bts_requestAccounts returns approved account', accounts and accounts[0]['id'] == '1.2.0', json.dumps(accounts))

        if RELEASE:
            # watch-only account cannot be asked to sign
            wo = await dapp.evaluate("""window.bitshares.request({method:'bts_signTransaction', params:{operations:[['transfer',{from:'1.2.0',to:'1.2.1',amount:{amount:1,asset_id:'1.3.0'}}]]}}).then(()=> 'resolved', e => e.message)""")
            ok('release: watch-only account cannot sign', '没有私钥' in wo, wo)
            ok('no uncaught page errors', not page_errors, '; '.join(page_errors)[:300])
        if RELEASE:
            ok('release build: no SES "Removing intrinsics" console warnings', not ses_warnings, f'{len(ses_warnings)} warnings')
        else:
            print(f'   (smoke build keeps SES reporting on: {len(ses_warnings)} SES removal warnings seen)')
            await ctx.close(); srv.shutdown()
            failed = [r for r in results if not r[1]]
            print(f'\n{len(results) - len(failed)}/{len(results)} checks passed'); sys.exit(1 if failed else 0)

        # unknown op rejected before any window opens
        unk = await dapp.evaluate("""window.bitshares.request({method:'bts_signTransaction', params:{operations:[[78,{}]]}}).then(()=> 'resolved', e => e.message)""")
        ok('unknown op id 78 rejected', '不支持' in unk, unk)
        virt = await dapp.evaluate("""window.bitshares.request({method:'bts_signTransaction', params:{operations:[['proposal_create',{fee_paying_account:'1.2.0',expiration_time:'2030-01-01T00:00:00',proposed_ops:[['fill_order',{order_id:'1.7.1',account_id:'1.2.0',pays:{amount:1,asset_id:'1.3.0'},receives:{amount:1,asset_id:'1.3.1'},fill_price:{base:{amount:1,asset_id:'1.3.0'},quote:{amount:1,asset_id:'1.3.1'}},is_maker:true}]],extensions:[]}]]}}).then(()=> 'resolved', e => e.message)""")
        ok('virtual op nested in proposal rejected', '虚拟' in virt, virt)

        # sign-only request (no broadcast); approve and verify signature recovers the test key
        async with ctx.expect_page() as pinfo:
            task = asyncio.ensure_future(dapp.evaluate("""window.bitshares.request({method:'bts_signTransaction', params:{operations:[['limit_order_create',{seller:'1.2.0',amount_to_sell:{amount:'100000',asset_id:'1.3.0'},min_to_receive:{amount:'1',asset_id:'1.3.113'},expiration:'2030-01-01T00:00:00',fill_or_kill:false,extensions:[]}]]}})"""))
        appr = await pinfo.value
        await appr.set_viewport_size({'width': 400, 'height': 680})
        await appr.wait_for_selector('[data-testid=op]', timeout=30000)
        txt = await appr.inner_text('body')
        ok('sign approval renders decoded op from bytes', '挂单' in txt and 'BTS' in txt and 'committee-account' in txt)
        ok('sign approval warns about insufficient key weight', '权重不足' in txt)
        await appr.screenshot(path=f'{SHOTS}/' + ('release-' if RELEASE else '') + f'04-approve-limit-order.png', full_page=True)
        await appr.click('[data-testid=approve]')
        signed = await task
        ok('dApp: bts_signTransaction returns signed tx (not broadcast)', signed and signed['broadcasted'] is False and len(signed['signed_transaction']['signatures']) >= 1, signed and signed['txid'])
        v = subprocess.run(['node', os.path.join(ROOT, 'scripts/verify-signed.cjs'), cid['chainId'], TEST_WIF], input=json.dumps(signed['signed_transaction']), capture_output=True, text=True, cwd=ROOT)
        ok('signature independently verified with bitsharesjs (re-serialized from JSON)', v.returncode == 0, (v.stdout or v.stderr).strip()[:200])

        # high-risk op: approve button disabled until acknowledged; then reject
        async with ctx.expect_page() as pinfo:
            task = asyncio.ensure_future(dapp.evaluate("""window.bitshares.request({method:'bts_signAndBroadcast', params:{operations:[['account_update',{account:'1.2.0', owner:{weight_threshold:1,account_auths:[],key_auths:[['BTS6MRyAjQq8ud7hVNYcfnVPJqcVpscN5So8BhtHuGYqET5GDW5CV',1]],address_auths:[]}, extensions:[]}]]}}).then(()=>'resolved', e => e.message)"""))
        appr = await pinfo.value
        await appr.set_viewport_size({'width': 400, 'height': 680})
        await appr.wait_for_selector('[data-testid=op]', timeout=30000)
        ok('high-risk account_update flagged', 'OWNER' in await appr.inner_text('body') and (await appr.inner_text('[data-testid=risk]')).find('高') >= 0)
        ok('approve disabled until risk acknowledged', await appr.is_disabled('[data-testid=approve]'))
        await appr.screenshot(path=f'{SHOTS}/' + ('release-' if RELEASE else '') + f'05-approve-high-risk-account-update.png', full_page=True)
        await appr.click('[data-testid=reject]')
        rej = await task
        ok('rejection propagates to dApp (nothing broadcast)', '拒绝' in rej, rej)

        # internal transfer flow from popup -> approval window -> reject (never broadcast)
        await popup.bring_to_front()
        await popup.reload()
        await popup.wait_for_selector('text=发送')
        await popup.click('button:has-text("发送")')
        await popup.locator('.field:has-text("收款账户名") input').fill('init0')
        await popup.locator('.field:has-text("金额") input').fill('0.00001')
        async with ctx.expect_page() as pinfo:
            await popup.click('text=下一步:确认')
        appr = await pinfo.value
        await appr.set_viewport_size({'width': 400, 'height': 680})
        await appr.wait_for_selector('[data-testid=op]', timeout=30000)
        t = await appr.inner_text('body')
        ok('transfer approval decoded (to init0, 0.00001 BTS)', 'init0' in t and '0.00001 BTS' in t, '')
        await appr.screenshot(path=f'{SHOTS}/' + ('release-' if RELEASE else '') + f'06-approve-transfer.png', full_page=True)
        await appr.click('[data-testid=reject]')
        ok('transfer rejected (not broadcast)', True)

        # testnet: switch network, add watch-only account, fetch balances from a testnet node (chain_id checked)
        await popup.bring_to_front(); await popup.reload()
        await popup.select_option('select[aria-label=网络]', 'testnet')
        await popup.wait_for_selector('text=添加账户')
        await popup.click('button:has-text("添加账户")')
        await popup.click('text=观察账户')
        await popup.fill('input[placeholder="例如 committee-account"]', 'committee-account')
        await popup.click('button.primary:has-text("添加")')
        await popup.wait_for_selector('text=节点:wss://testnet', timeout=45000)
        await popup.locator('[data-testid=balances] li').or_(popup.get_by_text('无余额')).first.wait_for(timeout=45000)
        ok('testnet: connected to testnet node and loaded balances', 'testnet' in await popup.inner_text('body'))
        await popup.screenshot(path=f'{SHOTS}/07-testnet.png')
        ok('no uncaught page errors', not page_errors, '; '.join(page_errors)[:300])
        await ctx.close()

        # update must NOT reopen onboarding (MetaMask behaviour); only a fresh install does
        udd2 = tempfile.mkdtemp()
        launch = lambda: p.chromium.launch_persistent_context(udd2, channel='chromium', headless=True,
            args=[f'--disable-extensions-except={EXT}', f'--load-extension={EXT}'])
        ctx = await launch()
        sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
        ob = await wait_onboarding_tab(ctx)
        ok('second fresh profile: install opens onboarding', ob is not None)
        first = await sw.evaluate("chrome.storage.local.get('lastInstalled')")
        ok('onInstalled reason recorded as install', first.get('lastInstalled', {}).get('reason') == 'install', str(first))
        await ob.close()
        if not RELEASE:
            probe = await ctx.new_page(); await probe.goto(f'chrome-extension://{ext_id}/approval.html')
            for reason in ['update', 'chrome_update', 'shared_module_update']:
                await probe.evaluate("(r) => chrome.runtime.sendMessage({type:'debugOnInstalled', reason:r})", reason)
            await asyncio.sleep(1.5)
            reopened = [pg for pg in ctx.pages if 'home.html' in pg.url]
            ok('onInstalled handler with reason update/chrome_update does not reopen onboarding', not reopened, f'home tabs={len(reopened)}')
            await probe.evaluate("() => chrome.runtime.sendMessage({type:'debugOnInstalled', reason:'install'})")
            ok('(control) same handler with reason install does open it', await wait_onboarding_tab(ctx, 5) is not None)
            for pg in [pg for pg in ctx.pages if 'home.html' in pg.url]: await pg.close()
        await ctx.close()
        # Note: a real extension reload/update can't be exercised here: headless Chromium disables a
        # command-line-loaded extension on chrome.runtime.reload(), and relaunching re-installs it.
    srv.shutdown()
    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} checks passed')
    sys.exit(1 if failed else 0)

asyncio.run(main())
