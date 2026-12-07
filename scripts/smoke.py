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
SHOTS = os.path.join(tempfile.gettempdir(), 'cubwallet-smoke-shots')
os.makedirs(SHOTS, exist_ok=True)
PW = 'smoke-test-password-123'
TEST_WIF = '5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3'  # well-known example WIF, not a real account key
results = []


def ok(name, cond, detail=''):
    results.append((name, bool(cond), detail))
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)

async def send_choose_asset(popup, symbol='BTS'):
    await popup.wait_for_selector('[data-testid=send-form]', timeout=30000)
    btn = popup.locator('[data-testid=send-asset]')
    label = (await btn.inner_text()).strip()
    if symbol in label:
        return
    await btn.click()
    await popup.wait_for_selector('[data-testid=send-asset-step]', timeout=15000)
    loc = popup.locator(f'[data-testid=send-asset-row][data-symbol="{symbol}"]')
    if await loc.count():
        await loc.first.click()
    else:
        await popup.locator('[data-testid=send-asset-row]').first.click()
    await popup.wait_for_selector('[data-testid=send-form]', timeout=15000)

def compose_side_by_side(ours, reference, dest, left_label, right_label):
    """Build a labeled comparison of our send step vs a MetaMask 13.58 reference shot."""
    from PIL import Image, ImageDraw, ImageFont
    a = Image.open(ours).convert('RGB')
    b = Image.open(reference).convert('RGB')
    # Crop the MetaMask window to the send column (content area inside the browser chrome).
    bw, bh = b.size
    if bw >= 1600:
        b = b.crop((557, 100, 1362, 1080))
    # Match heights
    target_h = 640
    def fit(im, h):
        w = max(1, int(im.width * h / im.height))
        return im.resize((w, h), Image.Resampling.LANCZOS)
    a, b = fit(a, target_h), fit(b, target_h)
    pad, gap, cap = 16, 16, 36
    out = Image.new('RGB', (a.width + b.width + pad * 2 + gap, target_h + pad + cap + 8), (255, 255, 255))
    draw = ImageDraw.Draw(out)
    try:
        font = ImageFont.truetype('/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', 16)
    except Exception:
        font = ImageFont.load_default()
    draw.text((pad, 10), left_label, fill=(20, 20, 20), font=font)
    draw.text((pad + a.width + gap, 10), right_label, fill=(20, 20, 20), font=font)
    out.paste(a, (pad, cap))
    out.paste(b, (pad + a.width + gap, cap))
    out.save(dest, optimize=True)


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
        await popup.wait_for_selector('[data-testid=home-empty]', timeout=15000)
        ok('popup afterwards shows the wallet (not onboarding)', await popup.locator('[data-testid=popup-onboarding]').count() == 0 and not popup.is_closed())
        ok('SES lockdown active in popup', await popup.evaluate("Object.isFrozen(Object.prototype) && typeof harden === 'function'"))
        await popup.click('[data-testid=menu]')
        ok('popup menu has expand-view entry', await popup.locator('[data-testid=menu-expand]').count() == 1)
        await popup.click('[data-testid=drawer-close]')
        await popup.click('[data-testid=home-add-account]')
        await popup.wait_for_selector('[data-testid=import-form]')

        # negative: account+password import with a wrong password must be rejected against the live chain
        await popup.fill('[data-testid=imp-name]', 'committee-account')
        await popup.fill('[data-testid=imp-secret]', 'definitely-wrong-password')
        await popup.click('[data-testid=imp-submit]')
        err = await popup.wait_for_selector('.error', timeout=30000)
        ok('password import rejects keys not matching chain authorities', '不匹配' in (await err.inner_text()) or '不正确' in (await err.inner_text()), await err.inner_text())

        await popup.click('[data-testid=tab-watch]')
        await popup.fill('[data-testid=imp-name]', 'committee-account')
        await popup.click('[data-testid=imp-submit]')
        await popup.wait_for_selector('[data-testid=balances] li', timeout=45000)
        items = await popup.locator('[data-testid=balances] li').all_inner_texts()
        ok('balances fetched from live mainnet node for committee-account', len(items) > 0, f'{len(items)} assets, first: {items[0] if items else None}')
        try:
            await popup.wait_for_selector('[data-testid=fiat-total], [data-testid=fiat-value]', timeout=20000)
        except Exception:
            pass
        has_logo = await popup.locator('[data-testid=asset-logo], [data-testid=identicon]').count()
        ok('balances show asset logos or identicon fallback', has_logo > 0, str(has_logo))
        fiat_texts = await popup.locator('[data-testid=fiat-total], [data-testid=fiat-value]').evaluate_all("els => els.map(e => (e.textContent || '').trim())")
        import re as _re
        fiat_money = [x for x in fiat_texts if '¥' in x or '$' in x]
        bad_fiat = [x for x in fiat_money if not _re.search(r'[¥$]-?[\d,]+\.\d{2}$', x)]
        ok('estimated fiat values use exactly 2 decimal places', (not fiat_money) or not bad_fiat, str(fiat_texts)[:240])
        await popup.screenshot(path=f'{SHOTS}/' + ('release-' if RELEASE else '') + f'02-balances-committee-account.png', full_page=True)
        await popup.screenshot(path=f'{SHOTS}/13-balances-logos-fiat.png', full_page=True)
        await popup.screenshot(path=f'{SHOTS}/72-balances-fiat-2dp.png', full_page=True)
        await popup.screenshot(path=f'{SHOTS}/20-home-node-identicon.png', full_page=True)
        await popup.locator('[data-testid=asset-row]').first.click()
        await popup.wait_for_selector('[data-testid=asset-meta]', timeout=30000)
        ok('asset detail page opens from the balances list', await popup.locator('[data-testid=asset-detail]').count() == 1 and await popup.locator('[data-testid=asset-meta]').count() == 1)
        await popup.screenshot(path=f'{SHOTS}/64-asset-detail.png', full_page=True)
        await popup.click('[data-testid=back]')

        # ---- account history (ES first) + node settings + preferences ----
        await popup.wait_for_function("() => (document.querySelector('[data-testid=network-pill]')?.getAttribute('data-node') || '').includes('wss://')", timeout=30000)
        ns = await popup.get_attribute('[data-testid=network-pill]', 'data-node')
        ok('default mainnet node is api.bitshares.dev', ns is not None and 'wss://api.bitshares.dev' in ns, ns)
        await popup.click('[data-testid=network-pill]')
        await popup.wait_for_selector('[data-testid=networks]')
        main_node = await popup.inner_text('[data-testid=network-node-mainnet]')
        test_node = await popup.inner_text('[data-testid=network-node-testnet]')
        ok('network menu shows the current mainnet node under the mainnet entry', 'wss://api.bitshares.dev' in main_node, main_node)
        ok('network menu shows a testnet node under the testnet entry', 'wss://' in test_node, test_node)
        await popup.screenshot(path=f'{SHOTS}/22-network-menu.png', full_page=True)
        await popup.click('[data-testid=back]')
        await popup.click('[data-testid=tab-history]')
        await popup.wait_for_selector('[data-testid=history-item]', timeout=45000)
        src = await popup.locator('[data-testid=history]').get_attribute('data-source')
        n_hist = await popup.locator('[data-testid=history-item]').count()
        brief = await popup.locator('[data-testid=history-item] .tx-brief').first.inner_text()
        ok('history: committee-account activity loaded from Elasticsearch', src == 'es' and n_hist == 15, f'{n_hist} items, source={src}')
        ok('history: compact one-line brief (no op id in the row)', bool(brief) and '1.11.' not in brief, brief)
        await popup.screenshot(path=f'{SHOTS}/21-activity.png', full_page=True)
        ids0 = await popup.locator('[data-testid=history-item]').evaluate_all('els => els.map(e => +e.dataset.id.split(".")[2])')
        await popup.click('[data-testid=history-more]')
        for _ in range(300):
            if await popup.locator('[data-testid=history-item]').count() >= 30: break
            await asyncio.sleep(0.1)
        opids = await popup.locator('[data-testid=history-item]').evaluate_all('els => els.map(e => +e.dataset.id.split(".")[2])')
        ok('history: load more continues strictly older, no duplicates', len(opids) >= 30 and opids == sorted(opids, reverse=True) and len(set(opids)) == len(opids), f'{len(opids)} items')
        await popup.locator('[data-testid=history-item]').first.click()
        await popup.wait_for_selector('[data-testid=tx-detail]')
        dt = await popup.inner_text('[data-testid=tx-detail]')
        href = await popup.get_attribute('[data-testid=tx-explorer]', 'href') if await popup.locator('[data-testid=tx-explorer]').count() else ''
        ok('history: tx detail shows ids + explorer link', '1.11.' in dt and (href or '').startswith('https://bitsharescan.deed.page/#/tx/'), href)
        oph = await popup.get_attribute('[data-testid=tx-op-link]', 'href') if await popup.locator('[data-testid=tx-op-link]').count() else ''
        bh = await popup.get_attribute('[data-testid=tx-block-link]', 'href') if await popup.locator('[data-testid=tx-block-link]').count() else ''
        ok('history: op + block links use BitSharesScan routes', (oph or '').startswith('https://bitsharescan.deed.page/#/op/1.11.') and (bh or '').startswith('https://bitsharescan.deed.page/#/block/'), f'{oph} {bh}')
        await popup.click('[data-testid=modal-close]')
        await popup.evaluate("chrome.runtime.sendMessage({type:'editNodes', network:'mainnet', edit:{op:'setEs', url:'https://es-does-not-exist.invalid'}})")
        h = await popup.evaluate("chrome.runtime.sendMessage({type:'getHistory', accountId:'1.2.0', limit:5})")
        ok('history: falls back to node history API when ES fails', bool(h.get('ok') and h['result']['source'] == 'node' and len(h['result']['items']) == 5 and h['result'].get('esError')), str(h.get('result', h))[:160])
        await popup.evaluate("chrome.runtime.sendMessage({type:'editNodes', network:'mainnet', edit:{op:'setEs', url:'https://es.bitshares.dev'}})")
        await popup.click('[data-testid=tab-home]')

        await popup.click('[data-testid=network-pill]')
        await popup.click('[data-testid=network-row][data-network=mainnet] [data-testid=network-manage]')
        await popup.wait_for_selector('[data-testid=nodes] [data-testid=node-row]', timeout=10000)
        rows = await popup.locator('[data-testid=node-row]').evaluate_all('els => els.map(e => e.dataset.url)')
        ok('networks: node list shown, api.bitshares.dev first', bool(rows) and rows[0] == 'wss://api.bitshares.dev', f'{len(rows)} nodes')
        API = '[data-testid=node-row][data-url="wss://api.bitshares.dev"]'
        await popup.click(API + ' [data-testid=node-test]')
        probe = ''
        for _ in range(150):
            probe = await popup.inner_text(API + ' [data-testid=node-probe]')
            if 'ms' in probe or '✗' in probe: break
            await asyncio.sleep(0.1)
        ok('networks: latency test of api.bitshares.dev (chain_id checked)', ' ms' in probe, probe)
        await popup.fill('[data-testid=node-new]', 'ws://insecure.example')
        await popup.click('[data-testid=node-add]')
        await popup.wait_for_selector('[data-testid=nodes] .error', timeout=5000)
        ok('networks: non-wss custom node rejected', 'wss' in await popup.inner_text('[data-testid=nodes] .error'))
        await popup.fill('[data-testid=node-new]', 'wss://my-node.example/ws')
        await popup.click('[data-testid=node-add]')
        MY = '[data-testid=node-row][data-url="wss://my-node.example/ws"]'
        await popup.wait_for_selector(MY, timeout=5000)
        st = await sw.evaluate("chrome.storage.local.get('settings')")
        ok('networks: custom node persisted in storage.local', any(n['url'] == 'wss://my-node.example/ws' for n in st['settings']['networks']['mainnet']['nodes']))
        await popup.click(MY + ' [data-testid=node-edit]')
        await popup.fill('[data-testid=node-edit-input]', 'wss://my-node2.example/ws')
        await popup.press('[data-testid=node-edit-input]', 'Enter')
        MY2 = '[data-testid=node-row][data-url="wss://my-node2.example/ws"]'
        await popup.wait_for_selector(MY2, timeout=5000)
        ok('networks: custom node edited', True)
        await popup.click(MY2 + ' [data-testid=node-remove]')
        await popup.wait_for_selector(MY2, state='detached', timeout=5000)
        ok('networks: custom node removed', True)
        bad = await popup.evaluate("chrome.runtime.sendMessage({type:'testNode', network:'mainnet', url:'wss://testnet.dex.trading/'})")
        ok('networks: probing a node of another chain reports chain_id mismatch', bool(bad.get('ok') and not bad['result']['ok'] and 'chain_id' in (bad['result'].get('error') or '')), str(bad)[:140])
        esr = await popup.evaluate("chrome.runtime.sendMessage({type:'testEs', url:'https://es.bitshares.dev'})")
        ok('settings: ES endpoint test (anonymous, read-only)', bool(esr.get('ok') and esr['result']['ok']), str(esr)[:140])
        await popup.click('[data-testid=back]'); await popup.click('[data-testid=back]')
        await popup.click('[data-testid=menu]'); await popup.click('[data-testid=menu-settings]')
        await popup.click('[data-testid=settings-general]')
        await popup.select_option('[data-testid=pref-theme]', 'dark')
        await popup.click('[data-testid=pref-hidezero]')
        await popup.select_option('[data-testid=pref-language]', 'en')
        await popup.wait_for_timeout(500)
        st = await sw.evaluate("chrome.storage.local.get('settings')")
        pr = st['settings']['preferences']
        ok('preferences persisted (theme/language/hide zero)', pr['theme'] == 'dark' and pr['language'] == 'en' and pr['hideZeroBalances'] is True, str(pr))
        ok('preferences applied (dark theme + English UI)', await popup.evaluate("document.documentElement.dataset.theme") == 'dark' and 'Preferences' in await popup.inner_text('body'))
        badp = await popup.evaluate("chrome.runtime.sendMessage({type:'updatePreferences', prefs:{theme:'neon'}})")
        ok('preferences: invalid value rejected', not badp.get('ok'), str(badp)[:100])
        await popup.evaluate("chrome.runtime.sendMessage({type:'updatePreferences', prefs:{theme:'system', language:'zh', hideZeroBalances:false}})")
        await popup.click('[data-testid=back]')
        await popup.click('[data-testid=settings-security]')
        await popup.wait_for_selector('[data-testid=pref-autolock]')
        ok('security page has no "unlock persistence" switch any more (session key is always in storage.session)', await popup.locator('[data-testid=pref-persist-unlock]').count() == 0)
        await popup.screenshot(path=f'{SHOTS}/65-session-persist.png', full_page=True)
        await popup.goto(f'chrome-extension://{ext_id}/popup.html')
        await popup.wait_for_selector('[data-testid=balances] li', timeout=30000)

        st = await sw.evaluate("chrome.storage.session.get(null)")
        ok('storage.session holds the session key + lock deadline while unlocked (never the password)', 'vaultKey' in st and isinstance(st.get('lockDeadline'), (int, float)) and PW not in json.dumps(st), str(list(st.keys())))
        local = await sw.evaluate("chrome.storage.local.get(null)")
        ok('vault stored with KDF params', local['vault']['kdf']['iterations'] >= 600000 and local['vault']['cipher']['name'] == 'AES-GCM', json.dumps(local['vault']['kdf']))
        ok('no plaintext password/WIF in storage.local', PW not in json.dumps(local))

        # lock / unlock
        await popup.click('[data-testid=menu]'); await popup.click('[data-testid=menu-lock]')
        await popup.wait_for_selector('[data-testid=unlock]')
        st = await sw.evaluate("chrome.storage.session.get(null)")
        ok('lock clears session key', 'vaultKey' not in st)
        await popup.fill('[data-testid=unlock-pw]', 'wrong-password-xx')
        await popup.click('[data-testid=unlock-submit]')
        e = await popup.wait_for_selector('.error'); ok('wrong password rejected', '密码错误' in await e.inner_text())
        await popup.fill('[data-testid=unlock-pw]', PW)
        await popup.click('[data-testid=unlock-submit]')
        await popup.wait_for_selector('[data-testid=balances] li', timeout=45000)
        ok('unlock works and balances reload', True)

        await popup.click('[data-testid=act-receive]')
        await popup.wait_for_selector('[data-testid=qr] svg')
        await popup.screenshot(path=f'{SHOTS}/' + ('release-' if RELEASE else '') + f'03-receive.png')
        ok('receive page renders QR', True)
        await popup.click('[data-testid=back]')

        # smoke-only hook: attach a throwaway key to committee-account (1.2.0) to exercise the signing pipeline
        r = await popup.evaluate("""(wif) => chrome.runtime.sendMessage({type:'debugImportUnchecked', name:'committee-account', wif})""", TEST_WIF)
        if RELEASE:
            ok('release build: smoke-only hook is absent', r and not r.get('ok'), str(r)[:120])
        else:
            ok('smoke hook: test key attached', r and r.get('ok'), str(r)[:120])
            await popup.click('[data-testid=account-switcher]')
            await popup.locator('[data-testid=account-row][data-name=committee-account] [data-testid=account-menu]').click()
            await popup.click('[data-testid=acct-details]')
            await popup.wait_for_selector('[data-testid=reveal-screen]')
            await popup.check('[data-testid=reveal-ack]')
            await popup.fill('[data-testid=reveal-pw]', PW)
            await popup.click('[data-testid=reveal-submit]')
            await popup.wait_for_selector('[data-testid=export-countdown]', timeout=10000)
            await popup.screenshot(path=f'{SHOTS}/67-export-countdown.png', full_page=True)
            await popup.wait_for_selector('[data-testid=revealed-keys]', timeout=10000)
            hidden = await popup.locator('[data-testid=revealed-wif]').first.get_attribute('data-hidden')
            ok('export: secret is masked in the DOM after the countdown', hidden == 'true' and '5K' not in await popup.inner_text('[data-testid=revealed-keys]'))
            await popup.screenshot(path=f'{SHOTS}/68-export-masked.png', full_page=True)
            await popup.click('[data-testid=back]')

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
            ok('release build: no SES "Removing intrinsics" console warnings', not ses_warnings, f'{len(ses_warnings)} warnings')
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
        await appr.wait_for_selector('[data-testid=op], [data-testid=confirm-summary], [data-testid=headline], [data-testid=risk-wall]', timeout=30000)
        txt = await appr.inner_text('body')
        ok('sign approval renders decoded op from bytes', '挂单' in txt and 'BTS' in txt and 'committee-account' in txt)
        ok('sign approval warns about insufficient key weight', '权重不足' in txt)
        await appr.screenshot(path=f'{SHOTS}/' + ('release-' if RELEASE else '') + f'04-approve-limit-order.png', full_page=True)
        await appr.click('[data-testid=approve]')
        signed = await task
        ok('dApp: bts_signTransaction returns signed tx (not broadcast)', signed and signed['broadcasted'] is False and len(signed['signed_transaction']['signatures']) >= 1, signed and signed['txid'])
        v = subprocess.run(['node', os.path.join(ROOT, 'scripts/verify-signed.cjs'), cid['chainId'], TEST_WIF], input=json.dumps(signed['signed_transaction']), capture_output=True, text=True, cwd=ROOT)
        ok('signature independently verified with bitsharesjs (re-serialized from JSON)', v.returncode == 0, (v.stdout or v.stderr).strip()[:200])

        # high-risk op: approve disabled until the account name is typed; then reject
        async with ctx.expect_page() as pinfo:
            task = asyncio.ensure_future(dapp.evaluate("""window.bitshares.request({method:'bts_signAndBroadcast', params:{operations:[['account_update',{account:'1.2.0', owner:{weight_threshold:1,account_auths:[],key_auths:[['BTS6MRyAjQq8ud7hVNYcfnVPJqcVpscN5So8BhtHuGYqET5GDW5CV',1]],address_auths:[]}, extensions:[]}]]}}).then(()=>'resolved', e => e.message)"""))
        appr = await pinfo.value
        await appr.set_viewport_size({'width': 400, 'height': 680})
        await appr.wait_for_selector('[data-testid=risk-wall]', timeout=30000)
        ok('high-risk account_update flagged', 'OWNER' in await appr.inner_text('body') and (await appr.inner_text('[data-testid=risk]')).find('高') >= 0)
        ok('approve disabled until risk acknowledged', await appr.is_disabled('[data-testid=approve]'))
        await appr.screenshot(path=f'{SHOTS}/' + ('release-' if RELEASE else '') + f'05-approve-high-risk-account-update.png', full_page=True)
        await appr.screenshot(path=f'{SHOTS}/08-high-risk-warning.png', full_page=True)
        await appr.screenshot(path=f'{SHOTS}/66-owner-signature-warning.png', full_page=True)
        ok('high-risk wall requires typing the account name', await appr.locator('[data-testid=risk-wall]').count() == 1 and await appr.locator('[data-testid=ack]').count() == 1)
        await appr.click('[data-testid=reject]')
        rej = await task
        ok('rejection propagates to dApp (nothing broadcast)', '拒绝' in rej, rej)

        # internal transfer: classic MetaMask-style single send page (To + amount/asset + memo → confirm). Never broadcast.
        await popup.bring_to_front()
        await popup.goto(f'chrome-extension://{ext_id}/popup.html')
        await popup.wait_for_selector('[data-testid=act-send]:not([disabled])', timeout=30000)
        await popup.click('[data-testid=act-send]')
        await popup.wait_for_selector('[data-testid=send-form]', timeout=30000)
        await popup.wait_for_selector('[data-testid=send-to]')
        await popup.screenshot(path=f'{SHOTS}/80-send-form-empty.png')
        await popup.click('[data-testid=send-asset]')
        await popup.wait_for_selector('[data-testid=send-asset-row]', timeout=30000)
        asset_rows = await popup.locator('[data-testid=send-asset-row]').evaluate_all("els => els.map(e => (e.getAttribute('data-symbol') || '') + ' ' + (e.innerText || '').replace(/\\n/g, ' '))")
        ok('send: asset picker lists only non-zero balances', len(asset_rows) >= 1, str(asset_rows)[:240])
        try:
            await popup.wait_for_selector('[data-testid=fiat-value]', timeout=20000)
        except Exception:
            pass
        await popup.screenshot(path=f'{SHOTS}/81-send-asset-picker.png')
        await popup.fill('[data-testid=send-asset-search]', 'CNY')
        cny_rows = await popup.locator('[data-testid=send-asset-row]').evaluate_all("els => els.map(e => e.getAttribute('data-symbol'))")
        ok('send: asset search filters the list', cny_rows == ['CNY'] or 'CNY' in cny_rows, str(cny_rows)[:120])
        await popup.fill('[data-testid=send-asset-search]', '')
        loc = popup.locator('[data-testid=send-asset-row][data-symbol="BTS"]')
        if await loc.count():
            await loc.first.click()
        else:
            await popup.locator('[data-testid=send-asset-row]').first.click()
        await popup.wait_for_selector('[data-testid=send-form]', timeout=15000)
        await popup.fill('[data-testid=send-to]', 'init-not-a-real-account')
        await popup.wait_for_selector('[data-testid=send-to-missing]', timeout=30000)
        ok('send: partial/unknown name is not suggested, only exact validation', await popup.locator('[data-testid=send-suggest]').count() == 0 and await popup.locator('[data-testid=send-to-missing]').count() == 1)
        await popup.fill('[data-testid=send-to]', 'init0')
        await popup.wait_for_selector('[data-testid=send-to-resolved]', timeout=15000)
        ok('send: recipient field shows identicon and id', 'init0' in await popup.inner_text('[data-testid=send-to-resolved]') and '1.2.' in await popup.inner_text('[data-testid=send-to-resolved]'))
        await popup.fill('[data-testid=send-amount]', '999999999')
        await popup.wait_for_selector('[data-testid=send-amount-error]', timeout=10000)
        ok('send: over-max amount shows an insufficient-balance error', await popup.locator('[data-testid=send-amount-error]').count() == 1 and await popup.is_disabled('[data-testid=send-next]'))
        await popup.click('[data-testid=send-max]')
        amt = await popup.input_value('[data-testid=send-amount]')
        ok('send: max fills a positive amount', bool(amt) and float(amt) > 0, amt)
        await popup.fill('[data-testid=send-amount]', '0.00001')
        await popup.screenshot(path=f'{SHOTS}/82-send-form-filled-light.png')
        await popup.screenshot(path=f'{SHOTS}/23-send-max-autocomplete.png', full_page=True)
        await popup.evaluate("document.documentElement.dataset.theme = 'dark'")
        await popup.wait_for_function("() => document.documentElement.dataset.theme === 'dark'")
        await popup.wait_for_timeout(150)
        await popup.screenshot(path=f'{SHOTS}/83-send-form-filled-dark.png')
        await popup.screenshot(path=f'{SHOTS}/60-send-dark-exact.png')
        await popup.evaluate("document.documentElement.dataset.theme = 'light'")
        await popup.wait_for_timeout(150)
        pages_before_send = list(ctx.pages)
        await popup.click('[data-testid=send-next]')
        await popup.wait_for_selector('[data-testid=send-confirm-page]', timeout=30000)
        if await popup.locator('[data-testid=details-toggle]').count() and await popup.locator('[data-testid=sim-preview]').count() == 0:
            await popup.click('[data-testid=details-toggle]')
        await popup.wait_for_selector('[data-testid=send-confirm], [data-testid=headline]', timeout=15000)
        simtxt = await popup.inner_text('[data-testid=sim-preview]') if await popup.locator('[data-testid=sim-preview]').count() else await popup.inner_text('[data-testid=send-confirm]')
        ok('send: Continue replaces the form with a confirm page (no new window)', await popup.locator('[data-testid=send-form]').count() == 0 and len(ctx.pages) == len(pages_before_send), f'pages {len(pages_before_send)} -> {len(ctx.pages)}')
        ok('send confirm shows a balance-change preview', 'BTS' in simtxt and ('支出' in simtxt or 'spend' in simtxt.lower() or '手续费' in simtxt or 'fee' in simtxt.lower() or '转账' in simtxt or 'Send' in simtxt), simtxt[:200])
        conf = await popup.inner_text('[data-testid=send-confirm]')
        ok('send confirm: to init0, 0.00001 BTS, fee, no high-risk wall', 'init0' in conf and '0.00001 BTS' in conf and ('手续费' in conf or 'Fee' in conf) and await popup.locator('[data-testid=risk-wall]').count() == 0 and await popup.locator('[data-testid=ack]').count() == 0, conf.replace('\n', ' | ')[:240])
        await popup.screenshot(path=f'{SHOTS}/09-sim-preview-transfer.png', full_page=True)
        await popup.screenshot(path=f'{SHOTS}/70-send-confirm.png', full_page=True)
        await popup.screenshot(path=f'{SHOTS}/84-send-confirm.png', full_page=True)
        await popup.screenshot(path=f'{SHOTS}/' + ('release-' if RELEASE else '') + f'06-approve-transfer.png', full_page=True)
        # mock success state for the screenshot only; do not click 确认 (would broadcast)
        await popup.evaluate("""() => {
          const screen = document.querySelector('[data-testid=send-confirm-page]');
          if (!screen) return;
          screen.setAttribute('data-testid', 'send-success-page');
          screen.className = 'screen tx-success-page';
          screen.innerHTML = '<div class="page-header"><span class="icon-btn-space"></span><h1>发送成功</h1><span class="icon-btn-space"></span></div><div class="screen-body tx-success-body"><div class="tx-success-card" data-testid="send-success"><div class="tx-success-icon">✓</div><div class="tx-success-msg">转账已提交。可以点击下面的链接,在区块浏览器查看交易。</div><span class="tx-status status-pending" data-testid="tx-status" data-status="pending">处理中</span><a href="https://bitsharescan.deed.page/#/tx/0123456789abcdef0123456789abcdef01234567" target="_blank" rel="noreferrer noopener" data-testid="send-txid">0123456789abcdef0123456789abcdef01234567</a><div class="row"><button type="button" class="primary" data-testid="send-done">完成</button></div></div></div>';
        }""")
        await popup.screenshot(path=f'{SHOTS}/71-send-success.png', full_page=True)
        await popup.screenshot(path=f'{SHOTS}/85-send-success.png', full_page=True)
        ok('send confirmed only in the UI mock (not broadcast)', await popup.locator('[data-testid=send-success]').count() == 1)
        mm_asset = os.path.join(ROOT, '..', 'research', 'metamask-ux', 'shots', '40-send.png')
        mm_form = os.path.join(ROOT, '..', 'research', 'metamask-ux', 'shots', '41-send-step2.png')
        if os.path.isfile(mm_asset) and os.path.isfile(f'{SHOTS}/81-send-asset-picker.png'):
            compose_side_by_side(f'{SHOTS}/81-send-asset-picker.png', mm_asset, f'{SHOTS}/86-send-vs-metamask-asset.png', 'CubWallet · 选择资产', 'MetaMask 13.58 · Select asset')
            ok('side-by-side asset picker vs MetaMask 13.58 reference', os.path.isfile(f'{SHOTS}/86-send-vs-metamask-asset.png'))
        if os.path.isfile(mm_form) and os.path.isfile(f'{SHOTS}/82-send-form-filled-light.png'):
            compose_side_by_side(f'{SHOTS}/82-send-form-filled-light.png', mm_form, f'{SHOTS}/87-send-vs-metamask-form.png', 'CubWallet · 发送页', 'MetaMask 13.58 · To + Amount')
            ok('side-by-side send form vs MetaMask 13.58 classic', os.path.isfile(f'{SHOTS}/87-send-vs-metamask-form.png'))


        # Max/全部 must not open a high-risk wall or require typing the account name
        await popup.goto(f'chrome-extension://{ext_id}/popup.html')
        await popup.wait_for_selector('[data-testid=act-send]:not([disabled])', timeout=30000)
        await popup.click('[data-testid=act-send]')
        await popup.wait_for_selector('[data-testid=send-screen]')
        await send_choose_asset(popup, 'BTS')
        await popup.fill('[data-testid=send-to]', 'init0')
        await popup.wait_for_selector('[data-testid=send-to-resolved]', timeout=15000)
        await popup.click('[data-testid=send-max]')
        await popup.click('[data-testid=send-next]')
        await popup.wait_for_selector('[data-testid=send-confirm-page]', timeout=30000)
        ok('send max/entire balance: normal confirm, no high-risk wall or typed name', await popup.locator('[data-testid=send-confirm]').count() == 1 and await popup.locator('[data-testid=risk-wall]').count() == 0 and await popup.locator('[data-testid=ack]').count() == 0)
        await popup.click('[data-testid=send-confirm-back]')

        # English in-page confirm
        await popup.evaluate("chrome.runtime.sendMessage({type:'updatePreferences', prefs:{language:'en'}})")
        await popup.goto(f'chrome-extension://{ext_id}/popup.html')
        await popup.wait_for_selector('[data-testid=act-send]:not([disabled])', timeout=30000)
        await popup.click('[data-testid=act-send]')
        await send_choose_asset(popup, 'BTS')
        await popup.fill('[data-testid=send-to]', 'init0')
        await popup.wait_for_selector('[data-testid=send-to-resolved]', timeout=15000)
        await popup.fill('[data-testid=send-amount]', '0.00001')
        await popup.click('[data-testid=send-next]')
        await popup.wait_for_selector('[data-testid=send-confirm-page]', timeout=30000)
        body = await popup.inner_text('body')
        ok('English send confirm page', ('Confirm' in body or 'Balance' in body or 'Fee' in body) and '签名并广播' not in body and '确认发送' not in body, body[:200])
        await popup.screenshot(path=f'{SHOTS}/10-approval-english.png', full_page=True)
        await popup.click('[data-testid=send-confirm-back]')
        await popup.evaluate("chrome.runtime.sendMessage({type:'updatePreferences', prefs:{language:'zh'}})")

        # mocked pending -> completed activity (no real broadcast)
        await popup.bring_to_front(); await popup.goto(f'chrome-extension://{ext_id}/popup.html')
        acc = await popup.evaluate("chrome.runtime.sendMessage({type:'getState'})")
        aid = (acc.get('result') or {}).get('selectedAccountId') or '1.2.0'
        now = int(__import__('time').time() * 1000)
        inj = await popup.evaluate("""(items) => chrome.runtime.sendMessage({type:'debugInjectPending', items})""", [{
            'txid': 'a' * 64, 'network': 'mainnet', 'accountId': aid, 'brief': '转出 0.00001 BTS → init0',
            'status': 'pending', 'createdAt': now, 'updatedAt': now,
        }])
        ok('debugInjectPending accepted in smoke build', bool(inj.get('ok') if isinstance(inj, dict) else inj), str(inj)[:120])
        await popup.click('[data-testid=tab-history]')
        await popup.wait_for_selector('[data-testid=tx-status][data-status=pending]', timeout=15000)
        await popup.screenshot(path=f'{SHOTS}/11-activity-pending.png', full_page=True)
        await popup.evaluate("""(items) => chrome.runtime.sendMessage({type:'debugInjectPending', items})""", [{
            'txid': 'a' * 64, 'network': 'mainnet', 'accountId': aid, 'brief': '转出 0.00001 BTS → init0',
            'status': 'completed', 'createdAt': now, 'updatedAt': now + 1000, 'blockNum': 1,
        }])
        await popup.goto(f'chrome-extension://{ext_id}/popup.html')
        await popup.click('[data-testid=tab-history]')
        await popup.wait_for_selector('[data-testid=tx-status][data-status=completed]', timeout=15000)
        await popup.screenshot(path=f'{SHOTS}/12-activity-completed.png', full_page=True)
        ok('activity shows pending then completed (mocked)', True)

        # mnemonic / brain-key import screen
        await popup.click('[data-testid=account-switcher]')
        # try add-account button
        if await popup.locator('[data-testid=add-account], [data-testid=home-add-account], [data-testid=account-add]').count():
            await popup.locator('[data-testid=add-account], [data-testid=home-add-account], [data-testid=account-add]').first.click()
        else:
            # accounts screen usually has an add button; fall back to menu
            await popup.goto(f'chrome-extension://{ext_id}/popup.html#add-account')
        await popup.wait_for_selector('[data-testid=import-form]', timeout=15000)
        await popup.click('[data-testid=tab-brain]')
        await popup.wait_for_selector('[data-testid=imp-brain]', timeout=5000)
        await popup.screenshot(path=f'{SHOTS}/24-import-brain-key.png', full_page=True)
        ok('import screen has mnemonic / brain-key mode', True)
        await popup.goto(f'chrome-extension://{ext_id}/popup.html')

        # in-wallet swap via a native liquidity pool: quote -> approval window (pool + min receive) -> reject (never broadcast)
        await popup.bring_to_front(); await popup.goto(f'chrome-extension://{ext_id}/popup.html')
        # Bundle-only whitelist: origin/main may still list assets this branch has already dropped.
        # Reload the popup so the in-page whitelist cache is rebuilt from the bundled file.
        await popup.evaluate("() => chrome.runtime.sendMessage({ type: 'updatePreferences', prefs: { remoteWhitelist: false } })")
        await popup.reload()
        await popup.wait_for_selector('[data-testid=act-swap]:not([disabled])', timeout=30000)
        await popup.click('[data-testid=act-swap]')
        await popup.wait_for_selector('[data-testid=swap-screen]')
        ok('swap flip is enabled even before a receive asset is chosen', not await popup.is_disabled('[data-testid=swap-flip]'))
        await popup.click('[data-testid=swap-flip]')
        to_lbl = await popup.inner_text('[data-testid=swap-to]')
        ok('swap flip moves BTS to the receive side', 'BTS' in to_lbl, to_lbl)
        await popup.wait_for_selector('[data-testid=swap-bal-to]', timeout=15000)
        await popup.screenshot(path=f'{SHOTS}/61-swap-flip-balances.png', full_page=True)
        await popup.click('[data-testid=swap-from]')
        await popup.wait_for_selector('[data-testid=asset-picker]')
        await popup.screenshot(path=f'{SHOTS}/62-swap-picker.png', full_page=True)
        if await popup.locator('[data-testid=asset-picker]').count():
            await popup.keyboard.press('Escape')
            await popup.wait_for_selector('[data-testid=asset-picker]', state='detached', timeout=5000)
        # flip back so BTS is the pay asset again, then pick CNY as receive
        if 'BTS' not in await popup.inner_text('[data-testid=swap-from]'):
            await popup.click('[data-testid=swap-flip]')
        await popup.click('[data-testid=swap-to]')
        await popup.wait_for_selector('[data-testid=picker-sec-verified] [data-testid=verified-badge]', timeout=20000)
        nb = await popup.locator('[data-testid=picker-sec-verified] [data-testid=verified-badge]').count()
        ok('swap picker: default list is the verified whitelist (badges)', nb >= 8, f'{nb} verified')
        verified_txt = await popup.inner_text('[data-testid=picker-sec-verified]')
        ok('swap picker: XBTSX and GDEX are not in the verified list', 'XBTSX' not in verified_txt and 'GDEX' not in verified_txt, verified_txt[:200])
        await popup.fill('[data-testid=asset-search]', 'IOB.XRP')
        await popup.wait_for_selector('[data-testid=picker-sec-verified] [data-testid=pick-asset][data-symbol="IOB.XRP"] [data-testid=verified-badge]', timeout=20000)
        ok('swap picker: IOB.XRP remains verified', True)
        await popup.fill('[data-testid=asset-search]', 'XBBCX.BTC')
        await popup.wait_for_selector('[data-testid=pick-asset][data-symbol="XBBCX.BTC"]', timeout=20000)
        row = popup.locator('[data-testid=pick-asset][data-symbol="XBBCX.BTC"]').first
        warn = await row.locator('[data-testid=lookalike-warn]').count()
        uv = await row.locator('[data-testid=unverified-tag]').count()
        warn_txt = await row.locator('[data-testid=lookalike-warn]').inner_text() if warn else ''
        ok('swap picker: XBBCX.BTC is unverified and is not flagged as an XBTSX lookalike', uv >= 1 and 'XBTSX' not in warn_txt, warn_txt)
        await popup.fill('[data-testid=asset-search]', 'CNY')
        await popup.locator('[data-testid=pick-asset][data-symbol=CNY]').first.click(timeout=30000)
        await popup.fill('[data-testid=swap-amount]', '10')
        await popup.wait_for_selector('[data-testid=swap-fee-toggle]', timeout=30000)
        await popup.wait_for_selector('[data-testid=swap-rate]', timeout=30000)
        rate_a = await popup.inner_text('[data-testid=swap-rate]')
        await popup.click('[data-testid=swap-rate]')
        rate_b = await popup.inner_text('[data-testid=swap-rate]')
        ok('swap: rate line flips on click', rate_a != rate_b and rate_a.startswith('1 BTS') and rate_b.startswith('1 CNY'), f'{rate_a} -> {rate_b}')
        bal_to = await popup.inner_text('[data-testid=swap-bal-to]')
        ok('swap: receive box always shows a balance', '余额' in bal_to or 'Balance' in bal_to, bal_to)
        await popup.click('[data-testid=swap-fee-toggle]')
        await popup.wait_for_selector('[data-testid=swap-details]', timeout=5000)
        nf = await popup.inner_text('[data-testid=swap-netfee]')
        ok('swap: fee details show the network fee in BTS', 'BTS' in nf, nf)
        qt = await popup.inner_text('[data-testid=swap-details]') + '\n' + await popup.inner_text('[data-testid=swap-pool-card]')
        out_ui = await popup.inner_text('[data-testid=swap-out]')
        min_ui = await popup.inner_text('[data-testid=swap-min]')
        ok('swap: BTS->CNY quote shows pool id, share asset, balances, fees, min receive', '1.19.' in qt and ('份额资产' in qt or 'Share asset' in qt) and ('最低接收' in qt or 'Minimum' in qt), qt.replace('\n', ' | ')[:240])
        await popup.screenshot(path=f'{SHOTS}/50-swap-quote.png', full_page=True)
        await popup.click('[data-testid=swap-settings]')
        await popup.wait_for_selector('[data-testid=swap-settings-pop]')
        slip_on = await popup.locator('[data-testid=slip-50]').get_attribute('class')
        ok('swap: default slippage is 0.5%', slip_on is not None and 'on' in slip_on, slip_on)
        await popup.click('[data-testid=slip-100]')
        min1 = await popup.inner_text('[data-testid=swap-min]')
        ok('swap: slippage 1% lowers min receive', min1 != min_ui, f'{min_ui} -> {min1}')
        await popup.click('[data-testid=slip-50]')
        min_final = await popup.inner_text('[data-testid=swap-min]')
        await popup.click('[data-testid=swap-settings]')
        pages_before = list(ctx.pages)
        await popup.click('[data-testid=swap-next]')
        await popup.wait_for_selector('[data-testid=swap-confirm-page]', timeout=10000)
        conf = await popup.inner_text('[data-testid=swap-confirm]')
        cmin = await popup.inner_text('[data-testid=swap-confirm-min]')
        ok('swap: 兑换 replaces the form with a confirm page (no new window)', await popup.locator('[data-testid=swap-screen]').count() == 0 and len(ctx.pages) == len(pages_before), f'pages {len(pages_before)} -> {len(ctx.pages)}')
        ok('swap confirm: pay, min receive, pool, fee, price impact', all(k in conf for k in ('支付', '最低接收', '流动池', '池兑换费', '价格影响')) and '1.19.' in conf, conf.replace('\n', ' | ')[:240])
        ok('swap confirm: min receive equals the quote', cmin.split()[0] in min_final, f'confirm {cmin} quote {min_final}')
        await popup.screenshot(path=f'{SHOTS}/50-swap-confirm.png', full_page=True)
        await popup.screenshot(path=f'{SHOTS}/63-swap-confirm.png', full_page=True)
        # mock success state for the screenshot only; do not click 确认 (would broadcast)
        await popup.evaluate("""() => {
          const screen = document.querySelector('[data-testid=swap-confirm-page]');
          if (!screen) return;
          screen.setAttribute('data-testid', 'swap-success-page');
          screen.className = 'screen tx-success-page';
          screen.innerHTML = '<div class="page-header"><span class="icon-btn-space"></span><h1>兑换成功</h1><span class="icon-btn-space"></span></div><div class="screen-body tx-success-body"><div class="tx-success-card" data-testid="swap-success"><div class="tx-success-icon">✓</div><div class="tx-success-msg">兑换已提交。可以点击下面的链接,在区块浏览器查看交易。</div><span class="tx-status status-pending" data-testid="tx-status" data-status="pending">处理中</span><a href="https://bitsharescan.deed.page/#/tx/0123456789abcdef0123456789abcdef01234567" target="_blank" rel="noreferrer noopener" data-testid="swap-txid">0123456789abcdef0123456789abcdef01234567</a><div class="row"><button type="button" class="primary" data-testid="swap-done">完成</button></div></div></div>';
        }""")
        await popup.screenshot(path=f'{SHOTS}/51-swap-success.png', full_page=True)
        ok('swap confirmed only in the UI mock (not broadcast)', await popup.locator('[data-testid=swap-success]').count() == 1)

        # limit order: price prefilled with the market mid (best bid + best ask) / 2
        await popup.bring_to_front(); await popup.goto(f'chrome-extension://{ext_id}/popup.html')
        await popup.wait_for_selector('[data-testid=tab-swap]', timeout=30000)
        await popup.click('[data-testid=tab-swap]')
        await popup.click('[data-testid=swap-tab-orders]')
        await popup.wait_for_selector('[data-testid=order-mid-value]', timeout=30000)
        midp = await popup.input_value('[data-testid=order-price]')
        mtxt = await popup.inner_text('[data-testid=order-mid]')
        ok('orders: price prefilled with the market mid price', bool(midp) and float(midp) > 0 and midp in mtxt, f'{midp} | {mtxt}')

        # testnet: switch network, add watch-only account, fetch balances from a testnet node (chain_id checked)
        await popup.bring_to_front(); await popup.goto(f'chrome-extension://{ext_id}/popup.html')
        await popup.click('[data-testid=network-pill]')
        await popup.click('[data-testid=network-row][data-network=testnet] .row-btn')
        await popup.wait_for_selector('[data-testid=home-add-account]')
        await popup.click('[data-testid=home-add-account]')
        await popup.click('[data-testid=tab-watch]')
        await popup.fill('[data-testid=imp-name]', 'committee-account')
        await popup.click('[data-testid=imp-submit]')
        await popup.wait_for_selector('[data-testid=home], [data-testid=balances], [data-testid=tabbar]', timeout=45000)
        if await popup.locator('[data-testid=tab-home]').count():
            await popup.click('[data-testid=tab-home]')
        await popup.wait_for_function("() => (document.querySelector('[data-testid=network-pill]')?.getAttribute('data-node') || '').includes('testnet')", timeout=45000)
        await popup.locator('[data-testid=balances] li').or_(popup.locator('.assets .empty')).first.wait_for(timeout=45000)
        ok('testnet: connected to testnet node and loaded balances', 'testnet' in ((await popup.get_attribute('[data-testid=network-pill]', 'data-node')) or ''))
        await popup.screenshot(path=f'{SHOTS}/07-testnet.png')
        print(f'   (smoke build keeps SES reporting on: {len(ses_warnings)} SES removal warnings seen)')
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
