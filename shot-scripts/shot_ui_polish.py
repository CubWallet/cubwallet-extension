"""Screenshots for the interaction polish (circular home actions, no ids in lists, titles-only DeFi cards,
no horizontal scrollbar, no swap Cancel). Never broadcasts.
Usage: python3 shot-scripts/shot_ui_polish.py dist-smoke /workspace/cubwallet-polish-shots [zh|en]
"""
import asyncio, os, sys, tempfile
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'scripts'))
from playwright.async_api import async_playwright
from smoke_onboarding import wait_onboarding_tab, onboard_create

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'dist-smoke'))
OUT = os.path.abspath(sys.argv[2] if len(sys.argv) > 2 else '/workspace/cubwallet-polish-shots')
LANG = sys.argv[3] if len(sys.argv) > 3 else 'zh'
os.makedirs(OUT, exist_ok=True)
PW = 'smoke-test-password-123'
TEST_WIF = '5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3'  # public example WIF, not a real account key
TEST_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'  # public BIP39 test vector
ARGS = [f'--disable-extensions-except={EXT}', f'--load-extension={EXT}', '--disable-features=DisableLoadExtensionCommandLineSwitch']
H = 600  # Chrome popups are at most 600px tall

async def shot(page, name):
    await page.wait_for_timeout(500)
    p = os.path.join(OUT, f'{LANG}-{name}')
    await page.screenshot(path=p)
    print('SHOT', p, flush=True)

async def overflow(page, label):
    """document width vs viewport, with the native scrollbar (class removed) and with the overlay one."""
    r = await page.evaluate("""() => {
      const h = document.documentElement, had = h.classList.contains('overlay-scroll');
      const m = () => ({ scrollW: h.scrollWidth, clientW: h.clientWidth, scrollH: h.scrollHeight, clientH: h.clientHeight });
      const a = m(); h.classList.remove('overlay-scroll'); const b = m(); if (had) h.classList.add('overlay-scroll');
      return { overlay: a, nativeScrollbar: b };
    }""")
    print('OVERFLOW', label, r, flush=True)
    return r

async def main():
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(tempfile.mkdtemp(), headless=False, args=ARGS)
        sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
        ext = sw.url.split('/')[2]
        ob = await wait_onboarding_tab(ctx, timeout=4)
        if ob is None:  # onInstalled did not fire in this Chromium: run the real handler through the smoke-only hook
            probe = await ctx.new_page()
            await probe.goto(f'chrome-extension://{ext}/popup.html')
            await probe.evaluate("() => chrome.runtime.sendMessage({type:'debugOnInstalled', reason:'install'})")
            await probe.close()
            ob = await wait_onboarding_tab(ctx)
        await onboard_create(ob, PW)
        pg = await ctx.new_page()
        await pg.set_viewport_size({'width': 360, 'height': H})
        await pg.goto(f'chrome-extension://{ext}/popup.html')
        await pg.wait_for_selector('.app, [data-testid=unlock]', timeout=30000)
        if await pg.locator('[data-testid=unlock]').count():  # the memory-only unlock is lost if the worker was recycled
            await pg.fill('[data-testid=unlock-pw]', PW)
            await pg.click('[data-testid=unlock-submit]')
            await pg.wait_for_selector('.app', timeout=30000)
        async def send(m):
            r = await pg.evaluate('(m) => chrome.runtime.sendMessage(m)', m)
            if r and not r.get('ok') and '锁定' in str(r.get('error')) and m.get('type') != 'unlock':
                await pg.evaluate('(m) => chrome.runtime.sendMessage(m)', {'type': 'unlock', 'password': PW})
                r = await pg.evaluate('(m) => chrome.runtime.sendMessage(m)', m)
            if not r or not r.get('ok'):
                raise RuntimeError(f"{m.get('type')}: {r and r.get('error')}")
            return r['result']
        await send({'type': 'updatePreferences', 'prefs': {'language': LANG}})
        await send({'type': 'debugImportUnchecked', 'name': 'init0', 'wif': TEST_WIF})
        st = await send({'type': 'debugStoreBackupPhrase', 'name': 'init0', 'phrase': TEST_PHRASE, 'walletPassword': PW})
        acct = {a['name']: a['id'] for a in st['accounts']}
        async def go(h=''):
            await pg.goto(f'chrome-extension://{ext}/popup.html' + h)
            await pg.reload()
            await pg.wait_for_selector('.app, [data-testid=unlock]', timeout=30000)
            if await pg.locator('[data-testid=unlock]').count():
                await pg.fill('[data-testid=unlock-pw]', PW)
                await pg.click('[data-testid=unlock-submit]')
                await pg.wait_for_selector('.app', timeout=30000)

        # 1. home: circular actions, no account id under the name, no asset ids in the list
        await go()
        await pg.wait_for_selector('[data-testid=asset-row]', timeout=60000)
        await pg.wait_for_timeout(2500)
        chip = await pg.inner_text('[data-testid=account-chip]')
        rows = await pg.locator('[data-testid=asset-row]').all_inner_texts()
        assert '1.2.' not in chip, chip
        assert not any('1.3.' in r for r in rows), rows
        print('chip:', chip, '| first rows:', [r.replace('\n', ' ') for r in rows[:3]])
        await shot(pg, '01-home.png')
        await overflow(pg, 'home')

        # 2. DeFi: titles only
        await go('#/defi')
        await pg.wait_for_selector('[data-testid=defi-group-advanced]', timeout=30000)
        assert await pg.locator('[data-testid=defi] .menu-sub').count() == 0
        await shot(pg, '02-defi.png')
        await overflow(pg, 'defi')

        # 3. swap tab: no Cancel
        await go('#/swap')
        await pg.wait_for_selector('[data-testid=swap-next]', timeout=30000)
        assert await pg.locator('button', has_text='取消' if LANG == 'zh' else 'Cancel').count() == 0
        await pg.locator('[data-testid=swap-next]').scroll_into_view_if_needed()
        await shot(pg, '03-swap-no-cancel.png')
        await overflow(pg, 'swap')

        # 4. security page
        await go('#/settings/security')
        await pg.wait_for_selector('[data-testid=pref-persist-unlock]', timeout=30000)
        await shot(pg, '04-security-top.png')
        await overflow(pg, 'security')
        await pg.select_option('[data-testid=pref-persist-unlock]', '1')
        await pg.wait_for_selector('[data-testid=persist-unlock-warn]')
        await shot(pg, '04b-security-persist-warning.png')
        await pg.select_option('[data-testid=pref-persist-unlock]', '0')
        await pg.locator('[data-testid=export-account]').first.scroll_into_view_if_needed()
        await shot(pg, '04c-security-export.png')

        # 5. help page (manual kept; DeFi explanations now live here)
        await go('#/help')
        await pg.wait_for_selector('[data-testid=help-page]', timeout=30000)
        await overflow(pg, 'help')
        await pg.locator('[data-testid=help-defi]').scroll_into_view_if_needed()
        await shot(pg, '05-help-defi.png')

        # 6. backup phrase view (account detail) with the shortened note
        await go('#/reveal/' + acct['init0'] + '%7Cphrase')
        await pg.wait_for_selector('[data-testid=phrase-form]')
        await pg.check('[data-testid=phrase-ack]')
        await pg.fill('[data-testid=phrase-pw]', PW)
        await pg.click('[data-testid=phrase-submit]')
        await pg.wait_for_selector('[data-testid=phrase-revealed]', timeout=30000)
        await pg.locator('[data-testid=phrase-section]').scroll_into_view_if_needed()
        await shot(pg, '06-backup-phrase.png')
        await overflow(pg, 'backup-phrase')
        # account detail top: the account id is still here
        await pg.evaluate('window.scrollTo(0,0)')
        await shot(pg, '07-account-detail-id.png')

        # 7. asset detail: the asset id is still here
        await go()
        await pg.wait_for_selector('[data-testid=asset-row]', timeout=60000)
        await pg.locator('[data-testid=asset-row]').first.click()
        await pg.wait_for_selector('[data-testid=asset-meta]', timeout=30000)
        assert '1.3.' in await pg.inner_text('[data-testid=asset-meta]')
        await shot(pg, '08-asset-detail-id.png')

        # 8. overlay scrollbar appears only while scrolling
        await go('#/defi')
        await pg.wait_for_selector('[data-testid=defi-group-advanced]')
        await pg.mouse.move(180, 300)
        await pg.mouse.wheel(0, 120)
        await pg.wait_for_timeout(200)
        vis = await pg.evaluate("getComputedStyle(document.querySelector('.os-thumb')).opacity")
        await shot(pg, '09-defi-scrolling-indicator.png')
        await pg.wait_for_timeout(1600)
        idle = await pg.evaluate("getComputedStyle(document.querySelector('.os-thumb')).opacity")
        print('scroll indicator opacity while scrolling / idle:', vis, idle)
        assert float(vis) > 0.5 and float(idle) == 0
        await ctx.close()

asyncio.run(main())
