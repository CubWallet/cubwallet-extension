"""Shared helper for the smoke tests: drive the full-page onboarding (home.html#onboarding)."""
import asyncio, base64, hashlib, json, os

def expected_extension_id(ext_dir):
    key = json.load(open(os.path.join(ext_dir, 'manifest.json')))['key']
    h = hashlib.sha256(base64.b64decode(key)).hexdigest()[:32]
    return ''.join(chr(ord('a') + int(c, 16)) for c in h)

async def wait_onboarding_tab(ctx, timeout=15):
    for _ in range(int(timeout * 10)):
        for pg in ctx.pages:
            if 'home.html' in pg.url:
                return pg
        await asyncio.sleep(0.1)
    return None

async def onboard_create(page, pw, shots=None):
    """welcome -> create -> terms -> password -> done -> open wallet. Returns strength label seen."""
    await page.set_viewport_size({'width': 1200, 'height': 860})
    await page.wait_for_selector('[data-testid=ob-welcome]', timeout=15000)
    if shots: await page.screenshot(path=shots + '/onboarding.png')
    await page.click('[data-testid=ob-create]')
    await page.wait_for_selector('[data-testid=ob-terms]')
    await page.check('[data-testid=ob-agree]')
    await page.click('[data-testid=ob-terms-next]')
    await page.wait_for_selector('[data-testid=ob-password]')
    await page.fill('[data-testid=ob-pw]', pw)
    await page.fill('[data-testid=ob-pw2]', pw)
    await page.check('[data-testid=ob-pw-ack]')
    strength = await page.inner_text('[data-testid=ob-strength]')
    if shots: await page.screenshot(path=shots + '/onboarding-password.png')
    await page.click('[data-testid=ob-create-wallet]')
    await page.wait_for_selector('[data-testid=ob-done]', timeout=60000)
    if shots: await page.screenshot(path=shots + '/onboarding-done.png')
    await page.click('[data-testid=ob-open-wallet]')
    await page.wait_for_selector('.app', timeout=15000)
    return strength
