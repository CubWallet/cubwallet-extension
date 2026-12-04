"""Screenshots for the DeFi grouping, backup-phrase re-view and in-app help.
Never broadcasts. Uses SMOKE-only debug messages to attach keys / a test phrase without on-chain checks.
Usage: python3 shot-scripts/shot_usability.py dist-smoke /workspace/cubwallet-usability-shots
"""
import asyncio, os, sys, tempfile
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'scripts'))
from playwright.async_api import async_playwright
from smoke_onboarding import wait_onboarding_tab, onboard_create

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'dist-smoke'))
OUT = os.path.abspath(sys.argv[2] if len(sys.argv) > 2 else '/workspace/cubwallet-usability-shots')
LANG = sys.argv[3] if len(sys.argv) > 3 else 'zh'
os.makedirs(OUT, exist_ok=True)
PW = 'smoke-test-password-123'
TEST_WIF = '5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3'  # public example WIF, not a real account key
TEST_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'  # public BIP39 test vector
ARGS = [f'--disable-extensions-except={EXT}', f'--load-extension={EXT}', '--disable-features=DisableLoadExtensionCommandLineSwitch']

async def shot(page, name, full=True):
    await page.wait_for_timeout(400)
    p = os.path.join(OUT, f'{LANG}-{name}')
    if full:  # tall viewport instead of full_page so the sticky header / tab bar stay in place
        h = await page.evaluate('document.documentElement.scrollHeight')
        await page.set_viewport_size({'width': 360, 'height': max(640, min(h, 2400))})
        await page.wait_for_timeout(300)
    await page.screenshot(path=p)
    if full:
        await page.set_viewport_size({'width': 360, 'height': 640})
    print('SHOT', p, flush=True)

async def main():
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(tempfile.mkdtemp(), headless=False, args=ARGS)
        ob = await wait_onboarding_tab(ctx)
        await onboard_create(ob, PW)
        sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
        ext = sw.url.split('/')[2]
        pg = await ctx.new_page()
        await pg.set_viewport_size({'width': 360, 'height': 640})
        await pg.goto(f'chrome-extension://{ext}/popup.html')
        await pg.wait_for_selector('.app', timeout=30000)
        async def send(m):
            r = await pg.evaluate('(m) => chrome.runtime.sendMessage(m)', m)
            if not r or not r.get('ok'):
                raise RuntimeError(f"{m.get('type')}: {r and r.get('error')}")
            return r['result']
        await send({'type': 'updatePreferences', 'prefs': {'language': LANG}})
        # "older" account: keys only, no saved phrase
        print(await send({'type': 'debugImportUnchecked', 'name': 'committee-account', 'wif': TEST_WIF}))
        # "new" account: keys + saved backup phrase (stands in for an account created after this change)
        print(await send({'type': 'debugImportUnchecked', 'name': 'init0', 'wif': TEST_WIF}))
        st = await send({'type': 'debugStoreBackupPhrase', 'name': 'init0', 'phrase': TEST_PHRASE, 'walletPassword': PW})
        print('init0 hasBackupPhrase', [a.get('hasBackupPhrase') for a in st['accounts'] if a['name'] == 'init0'])
        acct = {a['name']: a['id'] for a in st['accounts']}

        async def go(h=''):
            await pg.goto(f'chrome-extension://{ext}/popup.html' + h)
            await pg.reload()

        # 1. grouped DeFi menu
        await go('#/defi')
        await pg.wait_for_selector('[data-testid=defi-group-advanced]', timeout=30000)
        await shot(pg, '01-defi-grouped.png')

        # 2. help page from the drawer and from settings
        await go()
        await pg.wait_for_selector('[data-testid=topbar]', timeout=30000)
        await pg.click('[data-testid=menu]')
        await pg.wait_for_selector('[data-testid=drawer]')
        await shot(pg, '02-drawer-help.png', full=False)
        await pg.click('[data-testid=menu-help]')
        await pg.wait_for_selector('[data-testid=help-page]')
        await shot(pg, '03-help-page.png')
        await go('#/settings')
        await pg.wait_for_selector('[data-testid=settings-help]')
        await shot(pg, '04-settings-help-entry.png', full=False)

        # 3. security page: per-account export / view phrase
        await go('#/settings/security')
        await pg.wait_for_selector('[data-testid=export-account]')
        await pg.locator('[data-testid=export-account]').first.scroll_into_view_if_needed()
        await shot(pg, '05-security-export-and-phrase.png')

        # 4. newly created account: reveal the saved phrase
        await go('#/reveal/' + acct['init0'] + '%7Cphrase')
        await pg.wait_for_selector('[data-testid=phrase-form]')
        await pg.check('[data-testid=phrase-ack]')
        await pg.fill('[data-testid=phrase-pw]', PW)
        await pg.click('[data-testid=phrase-submit]')
        await pg.wait_for_selector('[data-testid=phrase-revealed]', timeout=30000)
        await pg.locator('[data-testid=phrase-section]').scroll_into_view_if_needed()
        await shot(pg, '06-phrase-hidden.png', full=False)
        hold = pg.locator('[data-testid=phrase-hold]')
        box = await hold.bounding_box()
        await pg.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
        await pg.mouse.down()
        await pg.wait_for_timeout(300)
        words = await pg.locator('[data-testid=phrase-word]').all_inner_texts()
        assert ' '.join(words) == TEST_PHRASE, words
        await pg.screenshot(path=os.path.join(OUT, f'{LANG}-07-phrase-revealed-new-account.png'), full_page=False)
        print('SHOT', os.path.join(OUT, f'{LANG}-07-phrase-revealed-new-account.png'))
        await pg.mouse.up()
        await pg.wait_for_timeout(200)
        assert 'abandon' not in await pg.inner_text('[data-testid=phrase-revealed]')

        # 5. older account: not saved
        await go('#/reveal/' + acct['committee-account'] + '%7Cphrase')
        await pg.wait_for_selector('[data-testid=phrase-not-saved]')
        await shot(pg, '08-phrase-not-saved-old-account.png', full=False)

        # 6. password change keeps the phrase readable with the new password
        await send({'type': 'changePassword', 'oldPassword': PW, 'newPassword': PW + '-new'})
        r = await send({'type': 'revealBackupPhrase', 'accountId': acct['init0'], 'password': PW + '-new'})
        assert r.get('phrase') == TEST_PHRASE
        print('after password change, phrase reveals with the new password: OK')
        try:
            await send({'type': 'revealBackupPhrase', 'accountId': acct['init0'], 'password': PW})
            raise AssertionError('old password still worked')
        except RuntimeError as e:
            print('old password rejected:', e)
        r_old = await send({'type': 'revealBackupPhrase', 'accountId': acct['committee-account'], 'password': PW + '-new'})
        print('old account phrase:', r_old)
        await ctx.close()

asyncio.run(main())
