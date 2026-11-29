"""
Headed (Xvfb) check of the approval-window placement: MetaMask-style popup at the
top-right of the focused browser window. Headless Chromium has no real window
geometry, so this runs under xvfb-run:  xvfb-run -s "-screen 0 1920x1080x24" python3 scripts/smoke_popup_position.py dist
Only a connect request is opened and then rejected; nothing is signed or broadcast.
"""
import asyncio, os, sys, tempfile, threading, http.server, socketserver
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXT = os.path.join(ROOT, sys.argv[1] if len(sys.argv) > 1 else 'dist')
SHOT = os.path.join(ROOT, 'screenshots-docs', 'v0.6', '52-approval-popup-position.png')
results = []
def ok(name, cond, detail=''):
    results.append(bool(cond)); print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)

class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.send_header('content-type', 'text/html'); self.end_headers(); self.wfile.write(b'<!doctype html><title>dApp</title><h1>dApp</h1>')
    def log_message(self, *a): pass

async def main():
    srv = socketserver.TCPServer(('127.0.0.1', 0), H); port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(tempfile.mkdtemp(), channel='chromium', headless=False, no_viewport=True,
            args=[f'--disable-extensions-except={EXT}', f'--load-extension={EXT}'])
        sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event('serviceworker')
        ext_id = sw.url.split('/')[2]
        await asyncio.sleep(1)
        ext = await ctx.new_page(); await ext.goto(f'chrome-extension://{ext_id}/approval.html')
        r = await ext.evaluate("chrome.runtime.sendMessage({type:'createWallet', password:'position-test-password-1'})")
        r2 = await ext.evaluate("chrome.runtime.sendMessage({type:'addWatchOnly', name:'committee-account'})")
        ok('wallet + watch-only account set up', r.get('ok') and r2.get('ok'), str(r2)[:100])
        for pg in list(ctx.pages):
            if pg is not ext: await pg.close()
        dapp = await ctx.new_page(); await dapp.goto(f'http://127.0.0.1:{port}/')
        await dapp.bring_to_front()
        await ext.evaluate("chrome.windows.getAll({windowTypes:['normal']}).then(ws => Promise.all(ws.map(w => chrome.windows.update(w.id, {state:'normal', left:200, top:100, width:1400, height:900, focused:true}))))")
        await asyncio.sleep(0.5)
        await dapp.wait_for_function('!!window.bitshares')
        async with ctx.expect_page() as pinfo:
            task = asyncio.ensure_future(dapp.evaluate("window.bitshares.request({method:'bts_requestAccounts'}).then(()=>'ok', e => e.message)"))
        appr = await pinfo.value
        await appr.wait_for_selector('[data-testid=origin]')
        await asyncio.sleep(0.5)
        wins = await ext.evaluate("chrome.windows.getAll().then(w => w.map(x => ({type:x.type, left:x.left, top:x.top, width:x.width, height:x.height})))")
        nw = [w for w in wins if w['type'] == 'normal'][0]; pw = [w for w in wins if w['type'] == 'popup'][-1]
        exp_left = nw['left'] + nw['width'] - pw['width'] - 16
        ok('popup ~360 px wide', 340 <= pw['width'] <= 400, str(pw))
        ok('popup right edge 16 px inside the browser window (under the toolbar icons)', abs(pw['left'] - exp_left) <= 8, f'browser {nw} popup {pw} expected left {exp_left}')
        ok('popup top just under the toolbar (window.top + ~80)', abs(pw['top'] - (nw['top'] + 80)) <= 8, f"top {pw['top']} vs {nw['top'] + 80}")
        os.makedirs(os.path.dirname(SHOT), exist_ok=True)
        import subprocess
        # whole virtual screen, so the popup's position relative to the browser window is visible
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'x11grab', '-video_size', '1920x1080', '-i', os.environ.get('DISPLAY', ':99'), '-frames:v', '1', SHOT])
        await appr.click('text=拒绝')
        ok('connect request rejected', '拒绝' in await task)
        await ctx.close()
    srv.shutdown()
    print(f'\n{sum(results)}/{len(results)} checks passed'); sys.exit(0 if all(results) else 1)

asyncio.run(main())
