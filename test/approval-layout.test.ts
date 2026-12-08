/**
 * Geometry of the message-sign confirm window at 380×620.
 * jsdom does not implement flex layout, so this drives headless Chromium
 * against the real stylesheet and the same class structure as SignMessage.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const css = join(root, 'static/styles.css');
const chrome = process.env.CHROME ?? '/usr/bin/google-chrome';

const REASON = 'This wallet does not have the current memo private key for alice, so it cannot sign the message';
const OVERLAP = 'This memo public key is also in the active or owner authority. This only signs the message above and is not broadcast. Content that starts with a chain id is rejected.';
const NOTICE = 'This is not a transaction and will not be broadcast. Signing proves you control this key. The site can use it to log you in or authorize an action.';

function page(message: string, expand: boolean): string {
  const expandBtn = expand ? '<button type="button" class="link" data-testid="msg-expand">Show less</button>' : '';
  return `<!doctype html>
<html><head><meta charset="utf-8"><link rel="stylesheet" href="file://${css}">
<style>html, body.approval { width: 380px !important; height: 620px !important; max-height: 620px !important; }</style>
</head>
<body class="approval"><div id="root"><div class="approval-page">
<header class="approval-head">
  <div class="origin-box origin-bar"><div class="origin">https://dapp.example</div><div class="muted small">BitShares Mainnet</div></div>
  <h1>Sign message</h1>
  <div class="error" data-testid="msg-block">${REASON}</div>
</header>
<div class="approval-body">
  <div class="msg-card"><table><tbody>
    <tr><th>Account</th><td>alice (1.2.17)</td></tr>
    <tr><th>Key</th><td>Memo public key (memo)</td></tr>
    <tr><th>Public key</th><td><code>BTS1111111111111111111111111111111114T1Anm</code></td></tr>
  </tbody></table></div>
  <div><div class="muted small">Message · ${message.length} bytes</div>
  <pre class="raw msg-body" data-testid="msg-body">${message}</pre>
  ${expandBtn}</div>
  <div class="warn">${NOTICE}</div>
  <div class="warn" data-testid="msg-key-overlap">${OVERLAP}</div>
</div>
<div class="approval-footer" data-testid="confirm-footer"><button type="button">Close</button><button type="button" class="primary" disabled>Sign</button></div>
</div></div>
<script>
function box(el){const r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height,width:r.width};}
function measure(){
  const body=document.querySelector('.approval-body');
  const pre=document.querySelector('[data-testid=msg-body]');
  const reason=document.querySelector('[data-testid=msg-block]');
  const footer=document.querySelector('[data-testid=confirm-footer]');
  const less=document.querySelector('[data-testid=msg-expand]');
  const preStyle=getComputedStyle(pre);
  const bodyStyle=getComputedStyle(body);
  const msgBefore=box(pre);
  let lessAfter=null;
  if (less) {
    less.scrollIntoView({block:'nearest'});
    lessAfter=box(less);
  }
  const out={
    page:box(document.querySelector('.approval-page')),
    pageClient:document.querySelector('.approval-page').clientHeight,
    pageScroll:document.querySelector('.approval-page').scrollHeight,
    bodyOverflow:getComputedStyle(document.body).overflowY,
    pageOverflow:getComputedStyle(document.querySelector('.approval-page')).overflowY,
    bodyOverflowY:bodyStyle.overflowY,
    bodyClient:body.clientHeight,
    bodyScroll:body.scrollHeight,
    scrollbar:body.offsetWidth-body.clientWidth,
    preClient:pre.clientHeight,
    preScroll:pre.scrollHeight,
    preMax:preStyle.maxHeight,
    reason:box(reason),
    footer:box(footer),
    msgBefore,
    lessAfter,
  };
  const preEl=document.createElement('pre');
  preEl.id='measure';
  preEl.textContent=JSON.stringify(out);
  document.body.appendChild(preEl);
}
addEventListener('load',()=>setTimeout(measure,50));
</script>
</body></html>`;
}

function measure(message: string, expand = true) {
  const dir = mkdtempSync(join(tmpdir(), 'cub-layout-'));
  const file = join(dir, 'index.html');
  writeFileSync(file, page(message, expand));
  const html = execFileSync(chrome, [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    // 380×707 yields a layout viewport of about 380×620 after headless UI.
    '--window-size=800,900', '--virtual-time-budget=2000', '--dump-dom', `file://${file}`,
  ], { encoding: 'utf8', timeout: 30_000 });
  const m = html.match(/<pre id="measure">([\s\S]*?)<\/pre>/);
  if (!m) throw new Error('chrome did not emit measurements:\n' + html.slice(0, 500));
  return JSON.parse(m[1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&')) as {
    pageClient: number; pageScroll: number; bodyOverflow: string; pageOverflow: string;
    bodyOverflowY: string; scrollbar: number;
    page: { top: number; bottom: number; height: number; width?: number };
    bodyClient: number; bodyScroll: number; preClient: number; preScroll: number;
    preMax: string;
    reason: { top: number; bottom: number; height: number };
    footer: { top: number; bottom: number; height: number };
    msgBefore: { top: number; bottom: number; height: number };
    lessAfter: { top: number; bottom: number } | null;
  };
}

describe('confirm window geometry at 380×620', () => {
  it('shows the blocked reason and the buttons without scrolling, and Show less is not under the footer', () => {
    const g = measure('M'.repeat(982), true);
    expect(g.page.width).toBeGreaterThanOrEqual(370);
    expect(g.page.width).toBeLessThanOrEqual(390);
    expect(g.page.height).toBeGreaterThanOrEqual(600);
    expect(g.page.height).toBeLessThanOrEqual(640);
    expect(g.bodyOverflow).toBe('hidden');
    expect(g.pageOverflow).toBe('hidden');
    expect(g.pageScroll).toBeLessThanOrEqual(g.pageClient + 2);
    expect(g.reason.height).toBeGreaterThan(20);
    expect(g.reason.top).toBeGreaterThanOrEqual(0);
    expect(g.reason.bottom).toBeLessThanOrEqual(g.footer.top + 0.5);
    expect(g.footer.bottom).toBeLessThanOrEqual(g.page.bottom + 1);
    expect(g.footer.top).toBeGreaterThan(g.page.height - 90);
    expect(g.preMax).toBe('none');
    expect(g.preScroll).toBeLessThanOrEqual(g.preClient + 2);
    expect(g.bodyScroll).toBeGreaterThan(g.bodyClient + 40);
    expect(g.bodyOverflowY === 'auto' || g.bodyOverflowY === 'scroll').toBe(true);
    expect(g.scrollbar).toBeGreaterThanOrEqual(8);
    expect(g.lessAfter).toBeTruthy();
    expect(g.lessAfter!.top).toBeGreaterThanOrEqual(g.reason.bottom);
    expect(g.lessAfter!.bottom).toBeLessThanOrEqual(g.footer.top + 0.5);
  });

  it('keeps a short message above the footer when the reason and the overlap warning are both shown', () => {
    const g = measure('Hello from the test dApp', false);
    expect(g.page.height).toBeGreaterThanOrEqual(600);
    expect(g.pageScroll).toBeLessThanOrEqual(g.pageClient + 2);
    expect(g.reason.top).toBeGreaterThanOrEqual(0);
    expect(g.reason.bottom).toBeLessThanOrEqual(g.footer.top + 0.5);
    expect(g.reason.bottom - g.reason.top).toBeGreaterThan(20);
    expect(g.msgBefore.top).toBeGreaterThanOrEqual(g.reason.bottom - 1);
    expect(g.msgBefore.bottom).toBeLessThanOrEqual(g.footer.top + 0.5);
    expect(g.msgBefore.height).toBeGreaterThan(12);
    expect(g.footer.bottom).toBeLessThanOrEqual(g.page.bottom + 1);
    if (g.bodyScroll > g.bodyClient + 2) {
      expect(g.bodyOverflowY === 'auto' || g.bodyOverflowY === 'scroll').toBe(true);
      expect(g.scrollbar).toBeGreaterThanOrEqual(8);
    }
  });
});
