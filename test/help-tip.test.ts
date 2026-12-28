// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { HelpTip } from '../src/lib/help-tip';
import { FLAG_GLOSS, GLOSSARY, gloss, type GlossKey } from '../src/lib/glossary';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => { root?.unmount(); });
  host?.remove();
  root = null;
  host = null;
  document.body.innerHTML = '';
});

function mount(text = '喂价说明') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => { root!.render(createElement(HelpTip, { text, testid: 'tip-under-test' })); });
  return host.querySelector('[data-testid="tip-under-test"]') as HTMLButtonElement;
}

describe('HelpTip interaction', () => {
  it('shows a portaled tooltip on hover, focus, and click, and closes on Escape', () => {
    const btn = mount();
    expect(document.querySelector('.help-tip-pop')).toBeNull();

    act(() => { btn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
    const hovered = document.querySelector('.help-tip-pop');
    expect(hovered?.textContent).toBe('喂价说明');
    expect(hovered?.parentElement).toBe(document.body);

    act(() => { btn.dispatchEvent(new MouseEvent('mouseout', { bubbles: true })); });
    act(() => { btn.focus(); });
    expect(document.querySelector('.help-tip-pop')?.textContent).toBe('喂价说明');

    act(() => { btn.click(); });
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(document.querySelector('.help-tip-pop')).toBeNull();
  });

  it('pins the tooltip on click so a tap still shows the explanation', () => {
    const btn = mount('强制清算说明');
    act(() => { btn.click(); });
    expect(document.querySelector('.help-tip-pop')?.textContent).toBe('强制清算说明');
    act(() => { btn.click(); });
    expect(document.querySelector('.help-tip-pop')).toBeNull();
  });
});

describe('glossary copy', () => {
  const required: GlossKey[] = [
    'smartcoin', 'feed', 'callPrice', 'icr', 'mcr', 'tcr', 'forceSettle', 'forceSettleDelay',
    'forceSettleOffset', 'forceSettleVolume', 'globalSettle', 'collateral', 'backing',
    'ltm', 'ltmAlready', 'ltmUpgrade', 'activeAuth', 'ownerAuth', 'memoKey', 'weight', 'threshold',
    'feePool', 'reviewPeriod', 'htlc', 'vesting', 'limitOrder',
  ];

  it('keeps bilingual explanations for the required terms', () => {
    for (const key of required) {
      expect(GLOSSARY[key].zh.length).toBeGreaterThan(8);
      expect(GLOSSARY[key].en.length).toBeGreaterThan(8);
    }
    for (const [key, row] of Object.entries(GLOSSARY)) {
      expect(row.zh.trim(), key).not.toBe('');
      expect(row.en.trim(), key).not.toBe('');
    }
    expect(GLOSSARY.smartcoin.zh).toContain('当喂价下降到强平触发价时');
    expect(GLOSSARY.forceSettle.zh).toContain('强制清算');
    expect(GLOSSARY.feed.zh).toContain('喂价');
    expect(GLOSSARY.icr.zh).toContain('初始质押率');
    expect(GLOSSARY.mcr.zh).toContain('维持质押率');
    expect(GLOSSARY.ltm.zh).toContain('80%');
    expect(GLOSSARY.ltm.zh).toContain('推荐');
    expect(GLOSSARY.ltmUpgrade.en.toLowerCase()).toContain('80%');
    expect(gloss((zh, en) => zh, 'ltm')).toContain('80%');
    expect(Object.keys(FLAG_GLOSS)).toHaveLength(9);
  });
});

describe('help tips on manage, wallet, and safe screens', () => {
  it('replaces native title-only help with the shared HelpTip', () => {
    const tip = read('src/lib/help-tip.tsx');
    expect(tip).toContain('createPortal');
    expect(tip).toContain('onMouseEnter');
    expect(tip).toContain('onFocus');
    expect(tip).toContain('onClick');
    expect(read('apps/manage/src/components/ui.tsx')).toContain("from '../../../../src/lib/help-tip'");
    expect(read('apps/manage/src/components/ui.tsx')).not.toContain('title={text}');
    expect(read('src/ui/kit.tsx')).toContain('export function HelpTip');
    expect(read('static/styles.css')).toContain('position: fixed');
    expect(read('apps/manage/src/styles.css')).toContain('.help-tip-pop { position: fixed');
  });

  it('covers smartcoin, lifetime membership, and the other manage pages', () => {
    const stable = read('apps/manage/src/pages/Stablecoin.tsx');
    expect(stable).toContain("gloss(t, 'feed')");
    expect(stable).toContain("gloss(t, 'icr')");
    expect(stable).toContain("gloss(t, 'mcr')");
    expect(stable).toContain("gloss(t, 'forceSettle')");
    const overview = read('apps/manage/src/pages/Overview.tsx');
    expect(overview).toContain('ltm-benefits');
    expect(overview).toContain("gloss(t, 'ltmUpgrade')");
    expect(overview).toContain("gloss(t, 'ltmAlready')");
    expect(overview).not.toContain('ltm-help');
    expect(overview).not.toContain("HelpTip text={gloss(t, 'ltmUpgrade')}");
    expect(overview).not.toContain("HelpTip text={gloss(t, 'ltmAlready')}");
    expect(read('src/lib/glossary.ts')).toContain('80%');
    for (const file of [
      'apps/manage/src/pages/Permissions.tsx',
      'apps/manage/src/pages/Assets.tsx',
      'apps/manage/src/pages/Governance.tsx',
      'apps/manage/src/pages/Proposals.tsx',
      'apps/manage/src/pages/Credit.tsx',
      'apps/manage/src/pages/Flash.tsx',
      'apps/manage/src/pages/Pools.tsx',
      'apps/manage/src/pages/Orders.tsx',
      'apps/manage/src/pages/Activity.tsx',
      'src/ui/smartcoin.tsx',
      'src/ui/defi.tsx',
      'src/ui/asset-issuer.tsx',
      'src/ui/asset-settle.tsx',
      'src/ui/htlc.tsx',
      'src/ui/voting.tsx',
      'apps/safe/src/App.tsx',
    ]) {
      expect(read(file), file).toMatch(/HelpTip|hint=\{gloss/);
    }
    expect(read('src/ui/smartcoin.tsx')).toContain("gloss(t, 'icr')");
    const defi = read('src/ui/defi.tsx');
    expect(defi).toContain("gloss(t, 'ltmAlready')");
    expect(defi).toContain("gloss(t, 'ltmUpgrade')");
    expect(defi).not.toContain("HelpTip text={gloss(t, 'ltmUpgrade')}");
    expect(read('apps/manage/src/pages/Permissions.tsx')).toContain("description={gloss(t, 'ownerAuth')}");
    expect(read('apps/manage/src/pages/Permissions.tsx')).not.toContain("HelpTip text={gloss(t, 'ownerAuth')}");
    expect(read('apps/safe/src/App.tsx')).toContain('GLOSSARY.safeExpiry.zh');
    expect(read('apps/manage/src/pages/Permissions.tsx')).not.toContain("t('终身会员', 'Lifetime member')");
  });
});
