// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { showAssetFlagControl } from '../src/ui/asset-issuer';
import { rankWebTabs } from '../src/ui/full-site';
import { historyMark, isHistoryMark, parseHash, reduceNav, topHash } from '../src/ui/route';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('full-view hash routing', () => {
  it('keeps DeFi sections in the hash and on a single tab entry', () => {
    expect(parseHash('')).toEqual([{ name: 'home' }]);
    expect(parseHash('#/defi')).toEqual([{ name: 'defi' }]);
    expect(parseHash('#/defi/voting')).toEqual([{ name: 'defi', arg: 'voting' }]);
    expect(parseHash('#/defi/menu')).toEqual([{ name: 'defi' }]);
    expect(parseHash('#/defi/nope')).toEqual([{ name: 'defi' }]);
    expect(topHash(parseHash('#/defi/voting'))).toBe('#/defi/voting');
    expect(parseHash('#/settings/security')).toEqual([
      { name: 'home' },
      { name: 'settings' },
      { name: 'settings', arg: 'security' },
    ]);
    expect(topHash([{ name: 'home' }])).toBe('');
  });

  it('pushes in the full view and only replaces in the popup', () => {
    const home = { stack: [{ name: 'home' }], index: 0 };
    const full = reduceNav(home, { type: 'tab', name: 'defi', arg: 'voting' }, true);
    expect(full.op).toBe('push');
    expect(full.next.index).toBe(1);
    expect(topHash(full.next.stack)).toBe('#/defi/voting');
    const popup = reduceNav(home, { type: 'go', name: 'settings' }, false);
    expect(popup.op).toBe('replace');
    expect(popup.next.index).toBe(0);
    expect(topHash(popup.next.stack)).toBe('#/settings');
  });

  it('uses browser Back after an in-app push, and walks a direct deep link locally', () => {
    const pushed = reduceNav({ stack: [{ name: 'defi' }], index: 0 }, { type: 'tab', name: 'defi', arg: 'pool' }, true);
    expect(reduceNav(pushed.next, { type: 'back' }, true).op).toBe('back');

    let state = { stack: parseHash('#/settings/security'), index: 0 };
    let step = reduceNav(state, { type: 'back' }, true);
    expect(step.op).toBe('replace');
    expect(topHash(step.next.stack)).toBe('#/settings');
    step = reduceNav(step.next, { type: 'back' }, true);
    expect(topHash(step.next.stack)).toBe('');

    const direct = reduceNav({ stack: parseHash('#/defi/voting'), index: 0 }, { type: 'back' }, true);
    expect(direct.op).toBe('replace');
    expect(direct.next.stack).toEqual([{ name: 'defi' }]);
  });

  it('adopts an external hash (address bar, or openHomeTab on an existing tab)', () => {
    const step = reduceNav({ stack: [{ name: 'home' }], index: 0 }, { type: 'hash', hash: '#/defi/htlc' }, true);
    expect(step.op).toBe('replace');
    expect(step.next.stack).toEqual([{ name: 'defi', arg: 'htlc' }]);
    expect(step.next.index).toBe(0);
    const same = reduceNav(step.next, { type: 'hash', hash: '#/defi/htlc' }, true);
    expect(same.op).toBe('none');
  });

  it('round-trips a history mark from popstate', () => {
    const mark = historyMark(2, [{ name: 'defi', arg: 'credit' }]);
    expect(isHistoryMark(mark)).toBe(true);
    expect(isHistoryMark(null)).toBe(false);
    expect(isHistoryMark({ cw: true, i: 1, stack: [] })).toBe(false);
    const restored = isHistoryMark(mark) ? mark.stack : parseHash('');
    expect(restored).toEqual([{ name: 'defi', arg: 'credit' }]);
  });
});

describe('full-view site tab', () => {
  it('skips this extension page and prefers the most recently used active web tab', () => {
    const ids = rankWebTabs([
      { id: 1, active: true, url: 'chrome-extension://abc/home.html', lastAccessed: 90 },
      { id: 2, active: true, url: 'https://example.com/app', lastAccessed: 10 },
      { id: 3, active: true, url: 'https://other.test/', lastAccessed: 40 },
      { id: 4, active: false, url: 'https://idle.test/', lastAccessed: 100 },
      { id: 6, active: true, url: 'chrome://settings', lastAccessed: 80 },
    ], 1, 'chrome-extension://abc/');
    expect(ids).toEqual([3, 2]);
  });

  it('still considers a tab whose URL is hidden (no tabs permission)', () => {
    expect(rankWebTabs([
      { id: 9, active: true, lastAccessed: 3 },
      { id: 5, active: true, lastAccessed: 1 },
    ], 9, 'chrome-extension://x/')).toEqual([5]);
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
    expect(read('src/ui/popup.tsx')).toContain("addEventListener('popstate'");
    expect(read('src/ui/popup.tsx')).toContain("addEventListener('hashchange'");
    expect(read('src/ui/popup.tsx')).toContain('history.pushState');
    expect(read('src/ui/popup.tsx')).toContain("'cw:navigate'");
    expect(read('src/ui/vesting.tsx')).toContain('className="card-hit"');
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
