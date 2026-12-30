// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { showAssetFlagControl } from '../src/ui/asset-issuer';
import { orderedWebTabIds, rankWebTabs, shouldRememberWebTab } from '../src/ui/full-site';
import { historyMark, isHistoryMark, parseHash, reduceNav, routeAfterPopupLoad, seedFullHistory, topHash } from '../src/ui/route';
import { alertTarget, alertTargetHash } from '../src/background/alerts';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('full-view hash routing', () => {
  it('sends old DeFi hashes home, and keeps Swap limit-order hashes on one tab entry', () => {
    expect(parseHash('')).toEqual([{ name: 'home' }]);
    expect(parseHash('#/defi')).toEqual([{ name: 'home' }]);
    expect(parseHash('#/defi/voting')).toEqual([{ name: 'home' }]);
    expect(parseHash('#/defi/menu')).toEqual([{ name: 'home' }]);
    expect(parseHash('#/defi/nope')).toEqual([{ name: 'home' }]);
    expect(parseHash('#/defi/orders')).toEqual([{ name: 'swap', arg: 'orders' }]);
    expect(parseHash('#/defi/pool-create')).toEqual([{ name: 'home' }]);
    expect(parseHash('#/defi/orders/1.7.42')).toEqual([{ name: 'swap', arg: 'orders/1.7.42' }]);
    expect(parseHash('#/defi/orders%2F1.7.42')).toEqual([{ name: 'swap', arg: 'orders/1.7.42' }]);
    expect(parseHash('#/swap/orders')).toEqual([{ name: 'swap', arg: 'orders' }]);
    expect(parseHash('#/swap/orders/1.7.42')).toEqual([{ name: 'swap', arg: 'orders/1.7.42' }]);
    expect(parseHash('#/history')).toEqual([{ name: 'history' }]);
    expect(parseHash('#/history/1.11.900')).toEqual([{ name: 'history', arg: '1.11.900' }]);
    expect(parseHash('#/history/nope')).toEqual([{ name: 'history' }]);
    expect(topHash(parseHash('#/swap/orders'))).toBe('#/swap/orders');
    expect(topHash(parseHash('#/history/1.11.900'))).toBe('#/history/1.11.900');
    expect(parseHash('#/settings/security')).toEqual([
      { name: 'home' },
      { name: 'settings' },
      { name: 'settings', arg: 'security' },
    ]);
    expect(topHash([{ name: 'home' }])).toBe('');
  });

  it('pushes in the full view and only replaces in the popup', () => {
    const home = { stack: [{ name: 'home' }], index: 0 };
    const full = reduceNav(home, { type: 'tab', name: 'swap', arg: 'orders' }, true);
    expect(full.op).toBe('push');
    expect(full.next.index).toBe(1);
    expect(topHash(full.next.stack)).toBe('#/swap/orders');
    const popup = reduceNav(home, { type: 'go', name: 'settings' }, false);
    expect(popup.op).toBe('replace');
    expect(popup.next.index).toBe(0);
    expect(topHash(popup.next.stack)).toBe('#/settings');
  });

  it('uses browser Back after an in-app push, and walks a direct deep link locally', () => {
    const pushed = reduceNav({ stack: [{ name: 'swap' }], index: 0 }, { type: 'tab', name: 'swap', arg: 'orders' }, true);
    expect(reduceNav(pushed.next, { type: 'back' }, true).op).toBe('back');

    let state = { stack: parseHash('#/settings/security'), index: 0 };
    let step = reduceNav(state, { type: 'back' }, true);
    expect(step.op).toBe('replace');
    expect(topHash(step.next.stack)).toBe('#/settings');
    step = reduceNav(step.next, { type: 'back' }, true);
    expect(topHash(step.next.stack)).toBe('');

    const direct = reduceNav({ stack: parseHash('#/swap/orders/1.7.42'), index: 0 }, { type: 'back' }, true);
    expect(direct.op).toBe('replace');
    expect(direct.next.stack).toEqual([{ name: 'swap' }]);
  });

  it('adopts an external hash (address bar, or openHomeTab on an existing tab)', () => {
    const step = reduceNav({ stack: [{ name: 'home' }], index: 0 }, { type: 'hash', hash: '#/swap/orders' }, true);
    expect(step.op).toBe('replace');
    expect(step.next.stack).toEqual([{ name: 'swap', arg: 'orders' }]);
    expect(step.next.index).toBe(0);
    const same = reduceNav(step.next, { type: 'hash', hash: '#/swap/orders' }, true);
    expect(same.op).toBe('none');
  });

  it('round-trips a history mark from popstate', () => {
    const mark = historyMark(2, [{ name: 'swap', arg: 'orders' }]);
    expect(isHistoryMark(mark)).toBe(true);
    expect(isHistoryMark(null)).toBe(false);
    expect(isHistoryMark({ cw: true, i: 1, stack: [] })).toBe(false);
    const restored = isHistoryMark(mark) ? mark.stack : parseHash('');
    expect(restored).toEqual([{ name: 'swap', arg: 'orders' }]);
  });
});

describe('full-view site tab', () => {
  it('skips this extension page and prefers the most recently used web tab, including a background tab', () => {
    const ids = rankWebTabs([
      { id: 1, active: true, url: 'chrome-extension://abc/home.html', lastAccessed: 90 },
      { id: 2, active: true, url: 'https://example.com/app', lastAccessed: 10 },
      { id: 3, active: true, url: 'https://other.test/', lastAccessed: 40 },
      { id: 4, active: false, url: 'https://idle.test/', lastAccessed: 100 },
      { id: 6, active: true, url: 'chrome://settings', lastAccessed: 80 },
    ], 1, 'chrome-extension://abc/');
    expect(ids).toEqual([4, 3, 2]);
    expect(orderedWebTabIds(3, [
      { id: 4, active: false, url: 'https://idle.test/', lastAccessed: 100 },
      { id: 3, active: true, url: 'https://other.test/', lastAccessed: 40 },
    ], 1, 'chrome-extension://abc/')).toEqual([3, 4]);
    expect(shouldRememberWebTab('https://dapp.example/', 'chrome-extension://abc/')).toBe(true);
    expect(shouldRememberWebTab('chrome-extension://abc/home.html', 'chrome-extension://abc/')).toBe(false);
    expect(shouldRememberWebTab(undefined, 'chrome-extension://abc/')).toBe(false);
  });

  it('still considers a tab whose URL is hidden (no tabs permission)', () => {
    expect(rankWebTabs([
      { id: 9, active: true, lastAccessed: 3 },
      { id: 5, active: true, lastAccessed: 1 },
    ], 9, 'chrome-extension://x/')).toEqual([5]);
  });
});

describe('full-view deep link and popup swap route', () => {
  it('puts the wallet home behind a deep link so browser Back does not leave the tab', () => {
    const seeded = seedFullHistory('#/settings/security', null);
    expect(seeded.writes.map((w) => w.op)).toEqual(['replace', 'push']);
    expect(seeded.writes[0]?.hash).toBe('');
    expect(seeded.writes[0]?.stack).toEqual([{ name: 'home' }]);
    expect(topHash(seeded.stack)).toBe('#/settings/security');
    expect(seeded.writes[1]?.index).toBe(0);
    const again = seedFullHistory('#/settings/security', historyMark(0, seeded.stack));
    expect(again.writes).toEqual([]);
    expect(seedFullHistory('', null).writes).toEqual([{ op: 'replace', index: 0, stack: [{ name: 'home' }], hash: '' }]);
  });

  it('restores a popup Swap limit subsection from the hash or the saved route', () => {
    expect(routeAfterPopupLoad('#/swap/orders', null)).toEqual([{ name: 'swap', arg: 'orders' }]);
    expect(routeAfterPopupLoad('', '#/swap/orders')).toEqual([{ name: 'swap', arg: 'orders' }]);
    expect(routeAfterPopupLoad('#/defi/orders', null)).toEqual([{ name: 'swap', arg: 'orders' }]);
    expect(routeAfterPopupLoad('', null)).toEqual([{ name: 'home' }]);
    expect(topHash(routeAfterPopupLoad('#/swap/orders', '#/swap'))).toBe('#/swap/orders');
  });
});

describe('alert notification opens the existing wallet tab', () => {
  it('maps fill alerts onto Swap limit orders and other DeFi alerts onto home', () => {
    expect(alertTargetHash('alert:proposal:1.10.5')).toBe('#/home');
    expect(alertTargetHash('alert:call:1.2.3:danger')).toBe('#/home');
    expect(alertTargetHash('alert:in:mainnet:1.2.5:1.11.9')).toBe('#/history/1.11.9');
    expect(alertTargetHash('alert:in-sum:testnet:1.2.5:1.11.3')).toBe('#/history');
    expect(alertTargetHash('alert:fill:mainnet:1.2.5:1.11.8:1.7.4:part')).toBe('#/swap/orders/1.7.4');
    expect(alertTargetHash('alert:fill:mainnet:1.2.5:1.11.8:1.7.4:full')).toBe('#/history/1.11.8');
    expect(alertTargetHash('alert:fill-sum:mainnet:1.2.5')).toBe('#/swap/orders');
    expect(alertTargetHash('alert:fill-sum:mainnet:1.2.5:1.11.9')).toBe('#/swap/orders');
    expect(alertTargetHash('alert:in-sum:mainnet:batch:1.11.9')).toBe('#/history');
    expect(alertTarget('alert:in:testnet:1.2.8:1.11.2')).toMatchObject({ network: 'testnet', accountId: '1.2.8' });
    expect(alertTargetHash('tx:1')).toBeNull();
    expect(read('src/background/index.ts')).toContain('openAlertNotification(nid, openHomeTab)');
    expect(read('src/background/alerts.ts')).not.toContain('tabs.create');
    expect(read('src/background/alerts.ts')).not.toContain('decryptMemo');
    expect(read('src/background/alerts.ts')).not.toContain('network_broadcast');
    expect(read('src/ui/popup.tsx')).toContain('focusId={route.arg}');
  });
});

describe('create-asset permission rows', () => {
  it('does not show a flag checkbox until the permission or the flag is on', () => {
    expect(showAssetFlagControl(0, 0, 0x02)).toBe(false);
    expect(showAssetFlagControl(0x02, 0, 0x02)).toBe(true);
    expect(showAssetFlagControl(0, 0x02, 0x02)).toBe(true);
    expect(showAssetFlagControl(0x01, 0, 0x02)).toBe(false);
    const src = read('src/ui/asset-issuer.tsx');
    expect(src).toContain("t('允许以后修改', 'Can change later')");
    expect(src).toContain("t('当前开启', 'Enabled now')");
    expect(src).not.toContain("t('标志', 'flag')");
  });
});

describe('full-view layout containment', () => {
  const css = read('static/styles.css');

  it('keeps the popup width and drops the 460px full-view column', () => {
    expect(css).toContain('body.popup { width: 360px; min-height: 600px; }');
    expect(css).not.toContain('460px');
    expect(css).toContain('798px');
    expect(css).toContain('62vw');
    expect(css).toContain('1200px');
    expect(css).toContain('85vw');
  });

  it('places the drawer and confirm screens in the column, with a scrollable body', () => {
    expect(read('src/ui/home.tsx')).toContain('<ColumnLayer>');
    expect(read('src/ui/ops-flow.tsx')).toContain('<ColumnLayer>');
    expect(read('src/ui/swap.tsx')).toContain('<ColumnLayer>');
    expect(read('src/ui/security.tsx')).toContain('<ColumnLayer>');
    expect(read('src/ui/popup.tsx')).toContain('seedFullHistory');
    expect(read('src/ui/popup.tsx')).toContain('<Header state={state} nav={nav} full />');
    expect(css).toContain('body.full .screen-scroll { display: flex; flex-direction: column; overflow: hidden; }');
    expect(css).toContain('body.full .screen-scroll > .screen { flex: 1 1 auto;');
    expect(read('src/ui/popup.tsx')).toContain("addEventListener('popstate'");
    expect(read('src/ui/popup.tsx')).toContain("addEventListener('hashchange'");
    expect(read('src/ui/popup.tsx')).toContain('history.pushState');
    expect(read('src/ui/popup.tsx')).toContain("'cw:navigate'");
    expect(read('src/ui/orders.tsx')).toContain('order-cancel-all');
    expect(read('src/background/index.ts')).toContain("type: 'cw:navigate'");

    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
    document.body.className = 'full';
    document.body.innerHTML = `
      <div class="app">
        <div class="full-top"><header class="app-header"></header></div>
        <div class="full-stage">
          <div class="app-col">
            <div class="tab-body"></div>
            <div class="overlay drawer-overlay"><aside class="drawer" data-testid="drawer"></aside></div>
            <div class="screen confirm-cover"></div>
            <nav class="tabbar"></nav>
          </div>
        </div>
      </div>`;
    const scroll = document.createElement('div');
    scroll.className = 'screen-scroll';
    const screen = document.createElement('div');
    screen.className = 'screen send-flow';
    const footer = document.createElement('div');
    footer.className = 'send-footer';
    screen.appendChild(footer);
    scroll.appendChild(screen);
    document.querySelector('.app-col')!.appendChild(scroll);
    expect(getComputedStyle(scroll).display).toBe('flex');
    expect(getComputedStyle(scroll).flexDirection).toBe('column');
    expect(getComputedStyle(screen).flexGrow).toBe('1');
    expect(getComputedStyle(footer).marginTop).toBe('auto');
    const overlay = document.querySelector('.overlay') as HTMLElement;
    const cover = document.querySelector('.confirm-cover') as HTMLElement;
    const col = document.querySelector('.app-col') as HTMLElement;
    const body = document.querySelector('.tab-body') as HTMLElement;
    const hit = document.createElement('button');
    hit.className = 'card-hit';
    document.body.appendChild(hit);
    expect(overlay.parentElement).toBe(col);
    expect(getComputedStyle(overlay).position).toBe('absolute');
    expect(getComputedStyle(cover).position).toBe('absolute');
    expect(getComputedStyle(col).overflow).toBe('hidden');
    expect(getComputedStyle(body).overflowY).toBe('auto');
    expect(getComputedStyle(hit).borderRadius).toBe('0px');

    document.body.className = 'popup';
    const popupOverlay = document.createElement('div');
    popupOverlay.className = 'overlay';
    const popupCover = document.createElement('div');
    popupCover.className = 'confirm-cover';
    document.body.appendChild(popupOverlay);
    document.body.appendChild(popupCover);
    expect(getComputedStyle(popupOverlay).position).toBe('fixed');
    expect(getComputedStyle(popupCover).position).toBe('fixed');
    expect(getComputedStyle(document.body).width).toBe('360px');
  });
});
