"""
Firefox smoke test for the Firefox package (dist-firefox/ or a zip): installs it as a temporary
add-on (same as about:debugging -> "Load Temporary Add-on") in headless Firefox via Selenium/geckodriver,
then drives onboarding, the popup page, lock/unlock, a live mainnet watch-only account and a local dApp
connect approval. NEVER signs or broadcasts anything.

  pip install selenium   # plus a Firefox >= 128 and geckodriver
  FIREFOX_BIN=/path/to/firefox GECKODRIVER=/path/to/geckodriver python3 scripts/smoke_firefox.py [dist-firefox] [shots-dir]
"""
import functools, http.server, json, os, socketserver, sys, tempfile, threading, time
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'dist-firefox'))
SHOTS = sys.argv[2] if len(sys.argv) > 2 else os.path.join(tempfile.gettempdir(), 'cubwallet-firefox-shots')
os.makedirs(SHOTS, exist_ok=True)
UUID = '0c0b0a00-c0b0-4a11-8e70-f1fef0000001'  # pinned moz-extension:// UUID for this test profile
BASE = f'moz-extension://{UUID}/'
PW = 'firefox-smoke-password-123'
results = []

def ok(name, cond, detail=''):
    results.append((name, bool(cond), detail))
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)

manifest = json.load(open(os.path.join(EXT, 'manifest.json'))) if os.path.isdir(EXT) else None
addon_id = (manifest or {}).get('browser_specific_settings', {}).get('gecko', {}).get('id', 'cubwallet@cubwallet.github.io')

o = Options()
if os.environ.get('FIREFOX_BIN'): o.binary_location = os.environ['FIREFOX_BIN']
if os.environ.get('HEADED') != '1': o.add_argument('-headless')
o.set_preference('extensions.webextensions.uuids', json.dumps({addon_id: UUID}))
o.set_preference('devtools.console.stdout.content', True)
svc = Service(os.environ.get('GECKODRIVER', 'geckodriver'), service_args=['--allow-system-access'],
              log_output=os.path.join(SHOTS, 'geckodriver.log'))
d = webdriver.Firefox(options=o, service=svc)

def wait(css, timeout=30):
    return WebDriverWait(d, timeout).until(lambda _: d.find_element(By.CSS_SELECTOR, css) if d.find_elements(By.CSS_SELECTOR, css) else False)

def click(css, timeout=30):
    WebDriverWait(d, timeout).until(lambda _: (lambda e: e and e[0].is_enabled() and e[0].is_displayed())(d.find_elements(By.CSS_SELECTOR, css)))
    d.find_element(By.CSS_SELECTOR, css).click()

def fill(css, text):
    e = wait(css); e.clear(); e.send_keys(text)

def wait_handle(pred, timeout=20):
    end = time.time() + timeout
    while time.time() < end:
        for h in d.window_handles:
            d.switch_to.window(h)
            if pred(d.current_url): return h
        time.sleep(0.3)
    return None

def run_async(js, *args):
    return d.execute_async_script("const done = arguments[arguments.length-1];(async () => {" + js + "})().then(done, e => done({error: String(e && e.message || e)}));", *args)

def shot(name):
    p = os.path.join(SHOTS, name); d.save_screenshot(p); return p

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

site = tempfile.mkdtemp()
open(os.path.join(site, 'index.html'), 'w').write('<!doctype html><title>dapp</title><h1>local dApp</h1>')
httpd = socketserver.TCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=site))
port = httpd.server_address[1]
threading.Thread(target=httpd.serve_forever, daemon=True).start()

try:
    v = d.capabilities.get('browserVersion')
    got = d.install_addon(EXT, temporary=True)
    ok('Firefox accepts the package as a temporary add-on', got == addon_id, f'Firefox {v}, id={got}')

    home = wait_handle(lambda u: u.startswith(BASE + 'home.html'))
    ok('fresh install opens onboarding tab (background event page runs onInstalled)', home is not None and d.current_url.endswith('#onboarding'), d.current_url)
    d.set_window_size(1200, 900)
    wait('[data-testid=ob-welcome]')
    # Marionette scripts run in a sandbox with its own Object; window.Object is the page realm's.
    SES = "return Object.isFrozen(window.Object.prototype) && Object.isFrozen(window.Array.prototype) && typeof harden === 'function'"
    ok('SES lockdown active in extension page', d.execute_script(SES))
    shot('firefox-01-onboarding.png')
    click('[data-testid=ob-import]')
    fill('[data-testid=ob-pw]', PW); fill('[data-testid=ob-pw2]', PW)
    click('[data-testid=ob-pw-ack]')
    click('[data-testid=ob-create-wallet]')
    wait('[data-testid=ob-import-step]', 90); click('[data-testid=ob-import-next]')
    wait('[data-testid=ob-defaults]'); click('[data-testid=ob-defaults-next]')
    wait('[data-testid=ob-done]', 60); click('[data-testid=ob-open-wallet]')
    wait('.app', 15)
    ok('create wallet via full-page onboarding (encrypted vault in storage.local)', True)
    st = run_async("return await chrome.storage.local.get('vault')")
    ok('vault stored with PBKDF2 600k + AES-GCM', st.get('vault', {}).get('kdf', {}).get('iterations', 0) >= 600000 and st['vault']['cipher']['name'] == 'AES-GCM')

    # the toolbar popup page, opened in a popup-sized window
    d.set_window_size(400, 640)
    d.execute_script("location.href = arguments[0]", BASE + 'popup.html')  # WebDriver may not navigate to moz-extension:// directly
    wait('[data-testid=home-empty]', 20)
    ok('SES lockdown active in popup', d.execute_script(SES))
    click('[data-testid=home-add-account]')
    wait('[data-testid=import-form]')
    click('[data-testid=tab-watch]')
    fill('[data-testid=imp-name]', 'committee-account')
    click('[data-testid=imp-submit]')
    wait('[data-testid=balances] li', 60)
    n = len(d.find_elements(By.CSS_SELECTOR, '[data-testid=balances] li'))
    ok('balances fetched from a live mainnet node (wss) in Firefox', n > 0, f'{n} assets')
    time.sleep(3)
    shot('firefox-02-popup-home.png')

    click('[data-testid=menu]'); click('[data-testid=menu-lock]')
    wait('[data-testid=unlock]')
    sess = run_async("return await chrome.storage.session.get(null)")
    ok('lock clears session key (storage.session)', 'vaultKey' not in sess, str(list(sess.keys())))
    shot('firefox-03-popup-unlock.png')
    fill('[data-testid=unlock-pw]', 'wrong-password-xx'); click('[data-testid=unlock-submit]')
    e = wait('.error'); ok('wrong password rejected', bool(e.text), e.text)
    fill('[data-testid=unlock-pw]', PW); click('[data-testid=unlock-submit]')
    wait('[data-testid=balances] li', 60)
    ok('unlock works and balances reload', True)
    wallet = d.current_window_handle

    # dApp: MAIN-world provider + isolated relay + approval window
    d.switch_to.new_window('tab')
    d.get(f'http://127.0.0.1:{port}/')
    try:
        WebDriverWait(d, 15).until(lambda _: d.execute_script('return !!window.bitshares'))
        has = True
    except Exception:
        has = False
    ok('dApp page gets window.bitshares (MAIN-world content script)', has)
    if has:
        cid = run_async("return await window.bitshares.request({method:'bts_chainId'})")
        ok('dApp: bts_chainId via content-script relay', str((cid or {}).get('chainId', '')).startswith('4018d784'), json.dumps(cid))
        dapp = d.current_window_handle
        d.execute_script("window.__acc = null; window.bitshares.request({method:'bts_requestAccounts'}).then(a => window.__acc = a, e => window.__acc = {error: e.message})")
        appr = wait_handle(lambda u: u.startswith(BASE + 'approval.html'))
        ok('connect request opens the approval window', appr is not None)
        if appr:
            d.set_window_size(400, 640)
            wait('[data-testid=origin]', 20)
            origin = d.find_element(By.CSS_SELECTOR, '[data-testid=origin]').text
            ok('approval shows the real dApp origin', origin == f'http://127.0.0.1:{port}', origin)
            shot('firefox-04-approval-connect.png')
            click('[data-testid=approve]')
            d.switch_to.window(dapp)
            WebDriverWait(d, 20).until(lambda _: d.execute_script('return window.__acc'))
            acc = d.execute_script('return window.__acc')
            ok('dApp: bts_requestAccounts returns the approved account', isinstance(acc, list) and acc and acc[0].get('id') == '1.2.0', json.dumps(acc)[:160])
finally:
    try: d.quit()
    except Exception: pass
    httpd.shutdown()

bad = [r for r in results if not r[1]]
print(f'\n{len(results) - len(bad)}/{len(results)} passed; screenshots in {SHOTS}')
sys.exit(1 if bad else 0)
