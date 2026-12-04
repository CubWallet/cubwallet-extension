"""Screenshots for the portfolio transfer dialog (desktop, Chinese UI).

Usage: python3 shot-scripts/shot_trade_transfer.py [--url http://127.0.0.1:5193/trade/]
Uses a MOCK window.bitshares provider connected to the public mainnet account `abit` (read-only
balances come from mainnet). The mock never signs; the form is filled but NOT submitted, so
nothing is broadcast.
"""
import argparse, asyncio, os
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'screenshots-docs', 'trade-transfer')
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


async def main(url):
    os.makedirs(OUT, exist_ok=True)
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True)
        page = await b.new_page(viewport={'width': 1440, 'height': 900})
        await page.add_init_script(MOCK % ('{"id":"%s","name":"%s"}' % (ACC['id'], ACC['name'])))
        await page.goto(url + '#/portfolio')
        await page.wait_for_selector('[data-testid=holding-row]', timeout=60000)
        await page.wait_for_function("() => { const t = document.querySelector('[data-testid=pf-total]'); return t && !/^\\$0\\.00$/.test(t.textContent.trim()); }", timeout=90000)
        await page.wait_for_timeout(3000)
        path = os.path.join(OUT, 'portfolio-transfer-entry.png')
        await page.screenshot(path=path)
        print('SHOT', path, flush=True)
        # open from the BTS holdings row (asset preselected)
        row = page.locator('[data-testid=holding-row]').filter(has=page.get_by_text('1.3.0', exact=True)).first
        await row.locator('[data-testid=holding-transfer]').click()
        await page.wait_for_selector('[data-testid=transfer-dialog]')
        await page.fill('[data-testid=transfer-to]', 'committee-account')
        await page.fill('[data-testid=transfer-amount]', '12.5')
        await page.fill('[data-testid=transfer-memo]', '测试备注')
        await page.wait_for_selector('[data-testid=transfer-to-ok]', timeout=20000)
        await page.locator('[data-testid=transfer-amount]').blur()
        await page.wait_for_timeout(1200)
        path = os.path.join(OUT, 'transfer-form-filled.png')
        await page.screenshot(path=path)
        print('SHOT', path, flush=True)
        print('submit enabled:', await page.locator('[data-testid=transfer-submit]').is_enabled())
        # validation states: missing account + over-balance
        await page.fill('[data-testid=transfer-to]', 'no-such-acct-zz9')
        await page.fill('[data-testid=transfer-amount]', '999999999')
        await page.locator('[data-testid=transfer-to]').blur(); await page.locator('[data-testid=transfer-amount]').blur()
        await page.wait_for_selector('[data-testid=transfer-to-err]', timeout=20000)
        await page.wait_for_timeout(800)
        path = os.path.join(OUT, 'transfer-form-errors.png')
        await page.screenshot(path=path)
        print('SHOT', path, flush=True)
        print('to-err:', await page.inner_text('[data-testid=transfer-to-err]'), '| amount-err:', await page.inner_text('[data-testid=transfer-amount-err]'))
        await b.close()

if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--url', default='http://127.0.0.1:5193/trade/')
    asyncio.run(main(ap.parse_args().url))
