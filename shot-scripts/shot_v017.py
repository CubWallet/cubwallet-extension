"""v0.17 (CubWallet · 小熊钱包) screenshots: onboarding, popup header, full-page header, menu footer, about page,
toolbar icon (headed Chromium on Xvfb with the extension pinned), trade site header, org site root. Nothing is broadcast.
Run the toolbar part with: xvfb-run -a -s '-screen 0 1280x800x24' python3 shot-scripts/shot_v017.py toolbar"""
import asyncio, json, os, sys, tempfile
sys.path.insert(0, os.path.dirname(__file__)); sys.path.insert(0, '/workspace/bts-wallet/scripts')
from playwright.async_api import async_playwright
from smoke_onboarding import wait_onboarding_tab, onboard_create
ROOT = '/workspace/bts-wallet'
OUT = os.path.join(ROOT, 'screenshots-docs', 'v0.17'); os.makedirs(OUT, exist_ok=True)
EXT = os.path.join(ROOT, 'dist')
EXT_ID = 'fcbagonpcgehhmhfflokjjfkdehclfpi'
TRADE = os.environ.get('TRADE_URL', 'http://127.0.0.1:5181/trade/')
SITE = os.environ.get('SITE_URL', 'https://cubwallet.github.io/')
PW = 'smoke-test-password-123'
R = []
def ok(n, c, d=''): R.append(c); print(('PASS ' if c else 'FAIL ') + n + (f' — {d}' if d else ''), flush=True)
async def shot(pg, name, full=False, el=None):
    await pg.wait_for_timeout(600)
    if el: await pg.locator(el).first.screenshot(path=f'{OUT}/{name}')
    else: await pg.screenshot(path=f'{OUT}/{name}', full_page=full)
    print('SHOT', name, flush=True)

async def launch(p, headless=True, pinned=False):
    udd = tempfile.mkdtemp()
    if pinned:
        os.makedirs(f'{udd}/Default', exist_ok=True)
        json.dump({'extensions': {'pinned_extensions': [EXT_ID]}}, open(f'{udd}/Default/Preferences', 'w'))
    return await p.chromium.launch_persistent_context(udd, channel='chromium', headless=headless,
        args=[f'--disable-extensions-except={EXT}', f'--load-extension={EXT}', '--disable-features=DisableLoadExtensionCommandLineSwitch', '--window-size=1280,800', '--window-position=0,0'],
        viewport=None if not headless else {'width': 1280, 'height': 800}, locale='zh-CN')

async def main():
    async with async_playwright() as p:
        ctx = await launch(p)
        sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
        eid = sw.url.split('/')[2]
        ok('extension id unchanged', eid == EXT_ID, eid)
        ob = await wait_onboarding_tab(ctx)
        await ob.wait_for_timeout(1500)
        body = await ob.inner_text('body')
        ok('onboarding shows the new name', '小熊钱包' in body and 'CubWallet' in body, body[:80].replace('\n', ' '))
        await shot(ob, '01-onboarding-welcome.png')
        await onboard_create(ob, PW)
        await ob.wait_for_timeout(1500)
        await shot(ob, '02-onboarding-done.png')
        pop = await ctx.new_page(); await pop.set_viewport_size({'width': 400, 'height': 600})
        await pop.goto(f'chrome-extension://{eid}/popup.html')
        await pop.wait_for_selector('[data-testid=topbar]', timeout=30000)
        r = await pop.evaluate("(p) => chrome.runtime.sendMessage(p)", {'type': 'addWatchOnly', 'name': 'abit'})
        ok('watch-only abit added', r and r.get('ok'))
        await pop.reload(); await pop.wait_for_selector('[data-testid=asset-row]', timeout=40000); await pop.wait_for_timeout(2500)
        ok('popup title', (await pop.title()) == 'CubWallet', await pop.title())
        await shot(pop, '03-popup-home-header.png')
        await pop.click('[data-testid=menu]'); await pop.wait_for_timeout(800)
        foot = await pop.inner_text('.drawer-foot')
        ok('menu footer shows CubWallet + version', 'CubWallet v0.17.0' in foot, foot)
        await shot(pop, '04-popup-menu.png')
        full = await ctx.new_page(); await full.set_viewport_size({'width': 1280, 'height': 760})
        await full.goto(f'chrome-extension://{eid}/home.html'); await full.wait_for_selector('[data-testid=asset-row]', timeout=40000); await full.wait_for_timeout(2000)
        await shot(full, '05-fullpage-brand-header.png')
        await full.close()
        await pop.goto(f'chrome-extension://{eid}/popup.html'); await pop.wait_for_selector('[data-testid=menu]', timeout=30000)
        await pop.click('[data-testid=menu]'); await pop.click('[data-testid=menu-settings]')
        await pop.click('[data-testid=settings-about]'); await pop.wait_for_timeout(1500)
        about = await pop.inner_text('body')
        ok('about page', 'CubWallet · 小熊钱包' in about and '0.17.0' in about, about[:120].replace('\n', ' '))
        await shot(pop, '06-about.png')
        # trade site (local build at /trade/) + live org site
        pg = await ctx.new_page()
        await pg.goto(TRADE + '#/'); await pg.wait_for_selector('[data-testid=token-row]', timeout=60000); await pg.wait_for_timeout(4000)
        ok('trade title', 'CubWallet Trade' in await pg.title(), await pg.title())
        await shot(pg, '07-trade-site.png')
        await shot(pg, '07b-trade-header.png', el='.topbar')
        await pg.goto(SITE); await pg.wait_for_timeout(2500)
        await shot(pg, '08-site-root.png')
        await pg.click('#lang'); await pg.wait_for_timeout(500)
        await shot(pg, '08b-site-root-en.png')
        await pg.goto(SITE + 'test-dapp/'); await pg.wait_for_timeout(3000)
        await shot(pg, '09-site-test-dapp.png')
        await ctx.close()
    print(f'{sum(R)}/{len(R)} passed')

async def toolbar():
    from PIL import ImageGrab
    async with async_playwright() as p:
        ctx = await launch(p, headless=False, pinned=True)
        await asyncio.sleep(4)
        for pg in ctx.pages:
            if 'onboarding' in pg.url: await pg.bring_to_front()
        await asyncio.sleep(3)
        im = ImageGrab.grab(xdisplay=os.environ.get('DISPLAY'))
        im.save(f'{OUT}/10-toolbar-full.png')
        w = im.size[0]
        im.crop((w - 420, 0, w, 90)).resize((840, 180)).save(f'{OUT}/10b-toolbar-icon-zoom.png')
        print('SHOT 10-toolbar-full.png / 10b-toolbar-icon-zoom.png', im.size)
        await ctx.close()

asyncio.run(toolbar() if 'toolbar' in sys.argv else main())
