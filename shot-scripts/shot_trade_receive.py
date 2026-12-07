"""Screenshots for the portfolio Receive dialog (desktop + mobile, Chinese UI).

Usage: python3 shot-scripts/shot_trade_receive.py [--url http://127.0.0.1:5180/trade/] [--out DIR]

Uses a MOCK window.bitshares provider connected to the public mainnet account `abit`
(read-only balances come from mainnet). Nothing is signed or broadcast.
Default --out is /workspace/receive-shots (and a copy under screenshots-docs/trade-receive).
"""
import argparse, asyncio, os, shutil
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO_OUT = os.path.join(ROOT, 'screenshots-docs', 'trade-receive')
ACC = {'id': '1.2.12376', 'name': 'abit'}
MOCK = """
(() => {
  const acc = %s;
  const listeners = {};
  window.bitshares = {
    isCubWallet: true,
    async request({ method }) {
      if (method === 'bts_chainId') return { chainId: '4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8', network: 'mainnet' };
      if (method === 'bts_accounts' || method === 'bts_requestAccounts') return [acc];
      throw new Error('mock provider: ' + method + ' disabled for screenshots');
    },
    on(e, f) { (listeners[e] ||= []).push(f); }, removeListener() {},
  };
  localStorage.setItem('bts-trade-account', acc.id);
  localStorage.setItem('bts-trade-lang', 'zh');
})();
"""
DISC_MOCK = """
(() => {
  const listeners = {};
  window.bitshares = {
    isCubWallet: true,
    async request({ method }) {
      if (method === 'bts_chainId') return { chainId: '4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8', network: 'mainnet' };
      if (method === 'bts_accounts') return [];
      throw new Error('mock provider: ' + method + ' disabled for screenshots');
    },
    on(e, f) { (listeners[e] ||= []).push(f); }, removeListener() {},
  };
  localStorage.removeItem('bts-trade-account');
  localStorage.setItem('bts-trade-lang', 'zh');
})();
"""


async def shot_connected(browser, url, out, width, height, prefix):
    page = await browser.new_page(viewport={'width': width, 'height': height})
    await page.add_init_script(MOCK % ('{"id":"%s","name":"%s"}' % (ACC['id'], ACC['name'])))
    await page.goto(url + '#/portfolio')
    await page.wait_for_selector('[data-testid=pf-receive]', timeout=60000)
    await page.wait_for_selector('[data-testid=holding-row]', timeout=60000)
    await page.wait_for_function("() => { const t = document.querySelector('[data-testid=pf-total]'); return t && !/^\\$0\\.00$/.test(t.textContent.trim()); }", timeout=90000)
    await page.wait_for_timeout(1500)
    path = os.path.join(out, f'{prefix}-portfolio-entry.png')
    await page.screenshot(path=path, full_page=False)
    print('SHOT', path, flush=True)
    await page.click('[data-testid=pf-receive]')
    await page.wait_for_selector('[data-testid=receive-dialog]')
    await page.wait_for_selector('[data-testid=receive-qr] svg')
    name = await page.inner_text('[data-testid=receive-name]')
    aid = await page.inner_text('[data-testid=receive-id]')
    print('receive', name, aid, flush=True)
    assert name == ACC['name'] and aid == ACC['id']
    await page.wait_for_timeout(400)
    path = os.path.join(out, f'{prefix}-receive-dialog.png')
    await page.screenshot(path=path, full_page=False)
    print('SHOT', path, flush=True)
    await page.close()


async def shot_disconnected(browser, url, out):
    page = await browser.new_page(viewport={'width': 1440, 'height': 900})
    await page.add_init_script(DISC_MOCK)
    await page.goto(url + '#/portfolio')
    await page.wait_for_selector('[data-testid=portfolio-page]', timeout=30000)
    await page.wait_for_timeout(800)
    # connect prompt, no receive dialog
    text = await page.inner_text('[data-testid=portfolio-page]')
    print('disconnected page contains connect prompt:', '连接' in text or 'Connect' in text, flush=True)
    path = os.path.join(out, 'desktop-disconnected.png')
    await page.screenshot(path=path, full_page=False)
    print('SHOT', path, flush=True)
    await page.close()


async def main(url, out):
    os.makedirs(out, exist_ok=True)
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True)
        await shot_disconnected(b, url, out)
        await shot_connected(b, url, out, 1440, 900, 'desktop')
        await shot_connected(b, url, out, 390, 844, 'mobile')
        await b.close()
    os.makedirs(REPO_OUT, exist_ok=True)
    for name in os.listdir(out):
        if name.endswith('.png'):
            shutil.copy2(os.path.join(out, name), os.path.join(REPO_OUT, name))
            print('COPY', os.path.join(REPO_OUT, name), flush=True)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--url', default='http://127.0.0.1:5180/trade/')
    ap.add_argument('--out', default='/workspace/receive-shots')
    args = ap.parse_args()
    asyncio.run(main(args.url, args.out))
