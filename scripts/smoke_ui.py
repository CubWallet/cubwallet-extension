"""
UI smoke + screenshots (screenshots-docs/v0.6/). Drives the MetaMask-style onboarding
(create path: password -> account name -> backup phrase -> quiz -> registration step, WITHOUT
registering anything) and every main-UI screen. Read-only against mainnet; never broadcasts,
never calls the faucet.
"""
import asyncio, json, os, sys, tempfile, random, string
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from smoke_onboarding import expected_extension_id, wait_onboarding_tab

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXT_NAME = sys.argv[1] if len(sys.argv) > 1 else 'dist-smoke'
EXT = os.path.join(ROOT, EXT_NAME)
SMOKE_BUILD = EXT_NAME != 'dist'
OUT = os.path.join(ROOT, 'screenshots-docs', 'v0.9-ui')
os.makedirs(OUT, exist_ok=True)
PKG_VER = json.load(open(os.path.join(ROOT, 'package.json'))).get('version', '')
PW = 'ui-smoke-password-456'
PW2 = 'ui-smoke-password-789'
TEST_WIF = '5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3'  # well-known example WIF, test only
results = []

def random_wif():
    import hashlib, secrets
    alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
    payload = b'\x80' + secrets.token_bytes(32)
    raw = payload + hashlib.sha256(hashlib.sha256(payload).digest()).digest()[:4]
    n = int.from_bytes(raw, 'big'); out = ''
    while n: n, r = divmod(n, 58); out = alphabet[r] + out
    return out

def ok(name, cond, detail=''):
    results.append((name, bool(cond), detail))
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)

async def shot(page, name, full=False):
    await page.wait_for_timeout(250)
    await page.screenshot(path=os.path.join(OUT, name + '.png'), full_page=full)

async def wait_text(page, sel, pred, timeout=30):
    t = ''
    for _ in range(int(timeout * 10)):
        if await page.locator(sel).count():
            t = await page.locator(sel).first.inner_text()
            if pred(t): return t
        await asyncio.sleep(0.1)
    return t

async def main():
    udd = tempfile.mkdtemp()
    errors = []
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(udd, channel='chromium', headless=True,
            args=[f'--disable-extensions-except={EXT}', f'--load-extension={EXT}'])
        sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
        ext_id = sw.url.split('/')[2]
        ok('extension id fixed', ext_id == expected_extension_id(EXT), ext_id)
        def watch(pg):
            pg.on('pageerror', lambda e: errors.append(str(e)))
            pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        ctx.on('page', watch)
        ob = await wait_onboarding_tab(ctx)
        watch(ob)
        await ob.set_viewport_size({'width': 1200, 'height': 860})
        await ob.wait_for_selector('[data-testid=ob-welcome]', timeout=15000)
        await shot(ob, '01-onboarding-welcome')
        await ob.select_option('[data-testid=ob-lang]', 'en')
        await ob.wait_for_selector('text=Create a new wallet')
        ok('onboarding: language dropdown switches to English', True)
        await shot(ob, '01b-onboarding-welcome-en')
        await ob.select_option('[data-testid=ob-lang]', 'zh')
        await ob.wait_for_selector('text=创建新钱包')

        await ob.click('[data-testid=ob-create]')
        await ob.wait_for_selector('[data-testid=ob-password]')
        ok('password: button disabled until valid + checkbox', await ob.is_disabled('[data-testid=ob-create-wallet]'))
        await ob.fill('[data-testid=ob-pw]', PW)
        await ob.fill('[data-testid=ob-pw2]', PW)
        ok('password: still disabled without the "cannot reset" checkbox', await ob.is_disabled('[data-testid=ob-create-wallet]'))
        await ob.check('[data-testid=ob-pw-ack]')
        await shot(ob, '02-onboarding-password')
        await ob.click('[data-testid=ob-create-wallet]')

        await ob.wait_for_selector('[data-testid=ob-name]', timeout=60000)
        await ob.fill('[data-testid=ob-new-name]', 'committee-account')
        st = await wait_text(ob, '[data-testid=ob-name-status]', lambda t: '已被注册' in t)
        ok('name step: existing on-chain name reported as taken', '已被注册' in st, st)
        await ob.fill('[data-testid=ob-new-name]', '1abc')
        st = await wait_text(ob, '[data-testid=ob-name-status]', lambda t: '字母开头' in t)
        ok('name step: invalid name flagged', '字母开头' in st, st)
        await ob.fill('[data-testid=ob-new-name]', 'quietzealousotter')
        st = await wait_text(ob, '[data-testid=ob-name-status]', lambda t: '高级' in t or '已被注册' in t)
        ok('name step: premium name warned (faucet refuses)', '高级' in st or '已被注册' in st, st)
        name = 'bts-ui-smoke-' + ''.join(random.choice(string.ascii_lowercase) for _ in range(6)) + '1'
        await ob.fill('[data-testid=ob-new-name]', name)
        st = await wait_text(ob, '[data-testid=ob-name-status]', lambda t: '可以注册' in t)
        ok('name step: free name available (read-only chain lookup)', '可以注册' in st, f'{name}: {st}')
        await shot(ob, '03-onboarding-account-name')
        await ob.click('[data-testid=ob-name-next]')

        await ob.wait_for_selector('[data-testid=ob-phrase]')
        ok('phrase: countdown before reveal; continue disabled', await ob.is_disabled('[data-testid=ob-phrase-next]') and await ob.locator('[data-testid=ob-phrase-countdown]').count() == 1)
        await shot(ob, '04-onboarding-phrase-blurred')
        await ob.wait_for_selector('[data-testid=ob-phrase-grid]', timeout=8000)
        ok('phrase: hidden in the DOM until hold', '•' in await ob.inner_text('[data-testid=ob-phrase-grid]') and all(w == '•••••' or '•' in w for w in await ob.locator('[data-testid=ob-word]').all_inner_texts()))
        box = ob.locator('[data-testid=ob-phrase-hold]')
        await box.hover()
        await ob.mouse.down()
        words = await ob.locator('[data-testid=ob-word]').all_inner_texts()
        await ob.mouse.up()
        ok('phrase: 12 words revealed while holding', len(words) == 12 and all(w.isalpha() for w in words), ' '.join(words[:2]) + ' …')
        await box.hover(); await ob.mouse.down()
        await shot(ob, '05-onboarding-phrase-revealed')
        await ob.mouse.up()
        await ob.click('[data-testid=ob-phrase-next]')

        await ob.wait_for_selector('[data-testid=ob-quiz]')
        await shot(ob, '06-onboarding-quiz')
        slots = await ob.locator('[data-testid=ob-quiz-slot]').evaluate_all('els => els.map(e => +e.dataset.index)')
        chips = await ob.locator('[data-testid=ob-quiz-chip]').all_inner_texts()
        ok('quiz: 3 missing words', len(slots) == 3 and len(chips) == 3, str(slots))
        # wrong order first (if the 3 words differ) -> error, then undo
        wrong = [c for c in chips if c != words[slots[0]]]
        if wrong:
            await ob.locator('[data-testid=ob-quiz-chip]', has_text=wrong[0]).first.click()
            await ob.locator('[data-testid=ob-quiz-slot]').first.click()  # undo
        used = set()
        for i in slots:
            idx = next(k for k, c in enumerate(chips) if c == words[i] and k not in used); used.add(idx)
            await ob.locator('[data-testid=ob-quiz-chip]').nth(idx).click()
        await ob.wait_for_selector('[data-testid=ob-quiz-perfect]')
        ok('quiz: correct order accepted ("Perfect" dialog)', True)
        await shot(ob, '07-onboarding-quiz-perfect')
        await ob.click('[data-testid=ob-quiz-gotit]')

        await ob.wait_for_selector('[data-testid=ob-register]')
        ok('register: faucet option offered on mainnet (not clicked)', await ob.locator('[data-testid=ob-register-faucet]').count() == 1)
        await shot(ob, '08-onboarding-register-faucet')
        await ob.click('[data-testid=ob-register-manual]')
        await ob.wait_for_selector('[data-testid=ob-register-keys]')
        keys_txt = await ob.inner_text('[data-testid=ob-register-keys]')
        ok('register: manual option shows owner/active/memo public keys', keys_txt.count('BTS') >= 3, '')
        await shot(ob, '09-onboarding-register-manual')
        await ob.click('[data-testid=ob-register-later]')

        await ob.wait_for_selector('[data-testid=ob-defaults]')
        await ob.click('[data-testid=nodes] [data-testid=node-test-all]')
        await wait_text(ob, '[data-testid=node-row][data-url="wss://api.bitshares.dev"] [data-testid=node-probe]', lambda t: 'ms' in t or '✗' in t, 15)
        await shot(ob, '10-onboarding-defaults')
        await ob.click('[data-testid=ob-es-toggle]')
        await ob.wait_for_timeout(300)
        es_off = (await sw.evaluate("chrome.storage.local.get('settings')"))['settings']['networks']['mainnet']['es']
        await ob.click('[data-testid=ob-es-toggle]')
        await ob.wait_for_timeout(300)
        es_on = (await sw.evaluate("chrome.storage.local.get('settings')"))['settings']['networks']['mainnet']['es']
        ok('defaults: ES history toggle persists (off -> on)', es_off == '' and es_on == 'https://es.bitshares.dev', f'{es_off!r} -> {es_on!r}')
        await ob.click('[data-testid=ob-defaults-next]')
        await ob.wait_for_selector('[data-testid=ob-done]')
        ok('done: pending registration note + pin hint', await ob.locator('[data-testid=ob-done-pending]').count() == 1 and await ob.locator('[data-testid=ob-pin]').count() == 1)
        await shot(ob, '11-onboarding-done')
        await ob.click('[data-testid=ob-open-wallet]')
        await ob.wait_for_selector('[data-testid=home-empty]')
        await shot(ob, '12-full-empty')
        local = await sw.evaluate("chrome.storage.local.get(null)")
        ok('the backup phrase is not stored anywhere', not any(w in json.dumps(local) for w in [' '.join(words)]) and ' '.join(words) not in json.dumps(await sw.evaluate("chrome.storage.session.get(null)")))

        # ---- main UI in the popup ----
        pop = await ctx.new_page(); watch(pop)
        await pop.set_viewport_size({'width': 360, 'height': 600})
        await pop.goto(f'chrome-extension://{ext_id}/popup.html')
        await pop.click('[data-testid=home-add-account]')
        await pop.wait_for_selector('[data-testid=add-account-screen]')
        await pop.click('[data-testid=tab-wif]')
        await pop.fill('[data-testid=imp-secret]', random_wif())  # fresh key: no on-chain account
        await pop.click('[data-testid=imp-submit]')
        e = await wait_text(pop, '.error', lambda t: len(t) > 0)
        ok('add account: WIF without on-chain account rejected', '没有关联' in e or '不是任何账户' in e, e)
        await pop.click('[data-testid=tab-password]')
        await shot(pop, '20-add-account-import')
        await pop.click('[data-testid=tab-create]')
        await pop.wait_for_selector('[data-testid=ob-name]')
        await shot(pop, '21-add-account-create')
        await pop.click('[data-testid=tab-import]')
        await pop.click('[data-testid=tab-watch]')
        await pop.fill('[data-testid=imp-name]', 'committee-account')
        await pop.click('[data-testid=imp-submit]')
        await pop.wait_for_selector('[data-testid=balances] li', timeout=45000)
        ok('home: watch-only account balances', True)
        await pop.wait_for_function("() => (document.querySelector('[data-testid=network-pill]')?.getAttribute('data-node') || '').includes('wss://')", timeout=30000)
        await shot(pop, '22-home-assets')
        # second watch-only account for the switcher
        await pop.click('[data-testid=account-switcher]')
        await pop.click('[data-testid=add-account]')
        await pop.click('[data-testid=tab-watch]')
        await pop.fill('[data-testid=imp-name]', 'init0')
        await pop.click('[data-testid=imp-submit]')
        await pop.wait_for_selector('[data-testid=home]')
        await pop.click('[data-testid=tab-history]')
        await pop.wait_for_selector('[data-testid=history-item]', timeout=45000)
        await shot(pop, '23-home-activity')
        await pop.locator('[data-testid=history-item]').first.click()
        await pop.wait_for_selector('[data-testid=tx-detail]')
        await shot(pop, '24-tx-detail')
        await pop.click('[data-testid=modal-close]')
        await pop.click('[data-testid=tab-home]')

        await pop.click('[data-testid=account-switcher]')
        await pop.wait_for_selector('[data-testid=accounts]')
        n = await pop.locator('[data-testid=account-row]').count()
        ok('account switcher lists both accounts', n == 2, str(n))
        await shot(pop, '25-account-switcher')
        await pop.locator('[data-testid=account-row][data-name=committee-account] [data-testid=account-menu]').click()
        await shot(pop, '26-account-menu')
        await pop.click('[data-testid=acct-rename]')
        await pop.fill('[data-testid=rename-input]', 'Committee')
        await pop.click('[data-testid=rename-save]')
        await pop.wait_for_selector('[data-testid=account-row][data-name=committee-account]:has-text("Committee")')
        ok('rename account (local label)', True)
        await pop.locator('[data-testid=account-row][data-name=committee-account] [data-testid=account-select]').click()
        await pop.wait_for_selector('[data-testid=account-switcher]:has-text("Committee")')
        ok('switch account via top-left switcher', True)

        await pop.click('[data-testid=menu]')
        await pop.wait_for_selector('[data-testid=drawer]')
        await shot(pop, '27-menu-drawer')
        await pop.click('[data-testid=menu-contacts]')
        await pop.click('[data-testid=contact-add]')
        await pop.fill('[data-testid=contact-name]', 'nonexistent-account-zz9')
        await pop.click('[data-testid=contact-save]')
        e = await wait_text(pop, '[data-testid=contact-form] .error', lambda t: len(t) > 0, 15)
        ok('contacts: non-existent account rejected', '不存在' in e, e)
        await pop.fill('[data-testid=contact-name]', 'init1')
        await pop.fill('[data-testid=contact-label]', 'Init One')
        await pop.click('[data-testid=contact-save]')
        await pop.wait_for_selector('[data-testid=contact-row][data-name=init1]', timeout=15000)
        ok('contacts: add contact', True)
        await shot(pop, '28-contacts')
        await pop.click('[data-testid=back]')
        await pop.click('[data-testid=menu]'); await pop.click('[data-testid=menu-permissions]')
        await pop.wait_for_selector('[data-testid=permissions]')
        await shot(pop, '29-connected-sites')
        await pop.click('[data-testid=back]')
        await pop.click('[data-testid=network-pill]')
        await pop.wait_for_selector('[data-testid=networks]')
        await shot(pop, '30-network-selector')
        await pop.click('[data-testid=network-row][data-network=mainnet] [data-testid=network-manage]')
        await pop.click('[data-testid=node-test-all]')
        await wait_text(pop, '[data-testid=node-row][data-url="wss://api.bitshares.dev"] [data-testid=node-probe]', lambda t: 'ms' in t or '✗' in t, 15)
        await pop.wait_for_timeout(2500)
        await shot(pop, '31-manage-nodes', full=True)
        await pop.click('[data-testid=back]'); await pop.click('[data-testid=back]')

        await pop.click('[data-testid=menu]'); await pop.click('[data-testid=menu-settings]')
        await pop.wait_for_selector('[data-testid=settings]')
        await shot(pop, '32-settings')
        for key, fname in [('general', '33-settings-general'), ('security', '34-settings-security'), ('privacy', '35-settings-privacy'), ('advanced', '36-settings-advanced'), ('about', '37-settings-about')]:
            await pop.click(f'[data-testid=settings-{key}]')
            await pop.wait_for_selector(f'[data-testid=settings-{key}-page]')
            await shot(pop, fname, full=key in ('advanced',))
            if key == 'about':
                v = await pop.inner_text('[data-testid=about-version]')
                ok(f'about shows version {PKG_VER}', PKG_VER in v, v)
            if key == 'advanced':
                cur = await pop.input_value('[data-testid=explorer-url]')
                ok('advanced: explorer defaults to BitSharesScan', cur == 'https://bitsharescan.deed.page/', cur)
                await pop.fill('[data-testid=explorer-url]', 'http://insecure.example')
                await pop.click('[data-testid=explorer-save]')
                e = await wait_text(pop, '[data-testid=explorer-settings] .error', lambda t: len(t) > 0, 10)
                ok('advanced: non-https explorer rejected', 'https' in e, e)
                await pop.fill('[data-testid=explorer-url]', 'https://my-explorer.example/')
                await pop.click('[data-testid=explorer-save]')
                await pop.wait_for_selector('[data-testid=explorer-saved]')
                st = (await sw.evaluate("chrome.storage.local.get('settings')"))['settings']
                ok('advanced: custom explorer saved', st['networks']['mainnet']['explorer'] == 'https://my-explorer.example/', st['networks']['mainnet']['explorer'])
                await pop.click('[data-testid=explorer-default]')
                await pop.wait_for_selector('[data-testid=explorer-saved]')
                st = (await sw.evaluate("chrome.storage.local.get('settings')"))['settings']
                ok('advanced: explorer reset to default', st['networks']['mainnet']['explorer'] == 'https://bitsharescan.deed.page/')
            if key == 'security':
                await pop.select_option('[data-testid=pref-autolock]', '30')
                await pop.wait_for_timeout(300)
                meta = (await sw.evaluate("chrome.storage.local.get('meta')"))['meta']
                ok('security: auto-lock minutes saved', meta['autoLockMinutes'] == 30, str(meta['autoLockMinutes']))
                await pop.fill('[data-testid=cp-old]', 'wrong-old-password')
                await pop.fill('[data-testid=cp-new]', PW2); await pop.fill('[data-testid=cp-new2]', PW2)
                await pop.click('[data-testid=cp-submit]')
                e = await wait_text(pop, '[data-testid=change-pw] .error', lambda t: len(t) > 0, 30)
                ok('change password: wrong current password rejected', '密码错误' in e, e)
                await pop.fill('[data-testid=cp-old]', PW)
                await pop.fill('[data-testid=cp-new]', PW2); await pop.fill('[data-testid=cp-new2]', PW2)
                await pop.click('[data-testid=cp-submit]')
                await pop.wait_for_selector('[data-testid=cp-ok]', timeout=60000)
                ok('change password: vault re-encrypted', True)
            await pop.click('[data-testid=back]')
        await pop.click('[data-testid=back]')

        # private key export (smoke build only: attach the public test WIF to committee-account)
        if SMOKE_BUILD:
            r = await pop.evaluate("(wif) => chrome.runtime.sendMessage({type:'debugImportUnchecked', name:'committee-account', wif})", TEST_WIF)
            ok('smoke hook: test key attached', r and r.get('ok'), str(r)[:80])
            await pop.reload()
            await pop.click('[data-testid=account-switcher]')
            await pop.locator('[data-testid=account-row][data-name=committee-account] [data-testid=account-menu]').click()
            await pop.click('[data-testid=acct-details]')
            await pop.wait_for_selector('[data-testid=reveal-screen]')
            await pop.check('[data-testid=reveal-ack]')
            await pop.fill('[data-testid=reveal-pw]', PW)
            await pop.click('[data-testid=reveal-submit]')
            e = await wait_text(pop, '[data-testid=reveal-screen] .error', lambda t: len(t) > 0, 30)
            ok('export key: old password no longer works', '密码错误' in e, e)
            await pop.fill('[data-testid=reveal-pw]', PW2)
            await pop.click('[data-testid=reveal-submit]')
            await pop.wait_for_selector('[data-testid=export-countdown]', timeout=10000)
            await shot(pop, '67-export-countdown')
            await pop.wait_for_selector('[data-testid=revealed-keys]', timeout=10000)
            hidden = await pop.locator('[data-testid=revealed-wif]').first.get_attribute('data-hidden')
            hidden_txt = await pop.locator('[data-testid=revealed-wif]').all_inner_texts()
            ok('export key: WIF masked in the DOM after countdown', hidden == 'true' and TEST_WIF not in ''.join(hidden_txt), str(hidden_txt)[:80])
            hold = pop.locator('[data-testid=revealed-wif-hold]').first
            await hold.hover(); await pop.mouse.down()
            wifs = await pop.locator('[data-testid=revealed-wif]').all_inner_texts()
            await shot(pop, '38-account-details-export')
            await pop.mouse.up()
            ok('export key: WIF revealed only with the (new) wallet password while holding', TEST_WIF in wifs, f'{len(wifs)} keys')
            await pop.click('text=隐藏')
            await pop.goto(f'chrome-extension://{ext_id}/popup.html')
            await pop.wait_for_selector('[data-testid=act-send]:not([disabled])', timeout=30000)
            await pop.click('[data-testid=act-send]')
            await pop.wait_for_selector('[data-testid=send-screen]')
            await pop.wait_for_timeout(1500)
            await shot(pop, '39-send')
            await pop.click('[data-testid=back]')
        await pop.click('[data-testid=act-receive]')
        await pop.wait_for_selector('[data-testid=qr] svg')
        await shot(pop, '40-receive')
        await pop.click('[data-testid=back]')

        # theme + language applied everywhere
        await pop.evaluate("chrome.runtime.sendMessage({type:'updatePreferences', prefs:{theme:'dark'}})")
        await pop.reload(); await pop.wait_for_selector('[data-testid=balances] li', timeout=45000)
        ok('dark theme applied', await pop.evaluate("document.documentElement.dataset.theme") == 'dark')
        await shot(pop, '41-home-dark')
        await pop.evaluate("chrome.runtime.sendMessage({type:'updatePreferences', prefs:{theme:'light', language:'en'}})")
        await pop.reload(); await pop.wait_for_selector('[data-testid=balances] li', timeout=45000)
        ok('English UI applied', 'Send' in await pop.inner_text('[data-testid=home]'))
        await shot(pop, '42-home-en')
        await pop.evaluate("chrome.runtime.sendMessage({type:'updatePreferences', prefs:{language:'zh', theme:'system'}})")

        # full-screen (expanded) view
        full = await ctx.new_page(); watch(full)
        await full.set_viewport_size({'width': 1200, 'height': 860})
        await full.goto(f'chrome-extension://{ext_id}/home.html')
        await full.wait_for_selector('[data-testid=balances] li', timeout=45000)
        await shot(full, '43-full-home')
        await full.click('[data-testid=menu]')
        await shot(full, '44-full-menu')
        await full.click('[data-testid=menu-settings]')
        await full.click('[data-testid=settings-general]')
        ok('full view routes are in the URL hash', full.url.endswith('#/settings/general'), full.url)
        await full.reload(); await full.wait_for_selector('[data-testid=settings-general-page]')
        ok('full view: reload keeps the route', True)

        # lock -> unlock with the new password
        await pop.goto(f'chrome-extension://{ext_id}/popup.html')
        await pop.click('[data-testid=menu]'); await pop.click('[data-testid=menu-lock]')
        await pop.wait_for_selector('[data-testid=unlock]')
        await shot(pop, '45-unlock')
        await pop.fill('[data-testid=unlock-pw]', PW2); await pop.click('[data-testid=unlock-submit]')
        await pop.wait_for_selector('[data-testid=home]', timeout=30000)
        ok('unlock with the changed password', True)
        bad = [e for e in errors if 'SES' not in e]
        ok('no uncaught page errors', not bad, '; '.join(bad)[:300])
        await ctx.close()
    failed = [r for r in results if not r[1]]
    print(f'\n{len(results) - len(failed)}/{len(results)} checks passed')
    sys.exit(1 if failed else 0)

asyncio.run(main())
