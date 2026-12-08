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
const OVERLAP = 'This memo public key is also in the active or owner authority. The wallet will not broadcast this signature as a transaction. Sign only text you can read. Content that starts with a chain id and looks like a transaction is rejected.';
const NOTICE = 'This is not a transaction and will not be broadcast. The signature only proves you control the key below. The site can use it to log you in or authorize an action. Sign only if you trust this request.';

function page(message: string): string {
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
  <div class="warn">${NOTICE}</div>
  <div class="msg-card"><table><tbody>
    <tr><th>Account</th><td>alice (1.2.17)</td></tr>
    <tr><th>Key</th><td>Memo public key (memo)</td></tr>
    <tr><th>Public key</th><td><code>BTS1111111111111111111111111111111114T1Anm</code></td></tr>
  </tbody></table></div>
  <div class="warn" data-testid="msg-key-overlap">${OVERLAP}</div>
  <div><div class="muted small">Message · ${message.length} bytes</div>
  <pre class="raw msg-body" data-testid="msg-body">${message}</pre>
  <button type="button" class="link" data-testid="msg-expand">Show less</button></div>
</div>
<div class="approval-footer" data-testid="confirm-footer"><button type="button">Close</button><button type="button" class="primary">Sign</button></div>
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
  const before=box(less);
  body.scrollTop=body.scrollHeight;
  const after=box(less);
  const out={
    innerHeight:window.innerHeight,
    innerWidth:window.innerWidth,
    page:box(document.querySelector('.approval-page')),
    docScroll:document.documentElement.scrollHeight,
    pageClient:document.querySelector('.approval-page').clientHeight,
    pageScroll:document.querySelector('.approval-page').scrollHeight,
    bodyOverflow:getComputedStyle(document.body).overflowY,
    pageOverflow:getComputedStyle(document.querySelector('.approval-page')).overflowY,
    bodyClient:body.clientHeight,
    bodyScroll:body.scrollHeight,
    preClient:pre.clientHeight,
    preScroll:pre.scrollHeight,
    preMax:preStyle.maxHeight,
    preOverflow:preStyle.overflowY,
    reason:box(reason),
    footer:box(footer),
    lessBefore:before,
    lessAfter:after,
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

function measure(message: string) {
  const dir = mkdtempSync(join(tmpdir(), 'cub-layout-'));
  const file = join(dir, 'index.html');
  writeFileSync(file, page(message));
  const html = execFileSync(chrome, [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    // 380×707 yields a layout viewport of about 380×620 after headless UI.
    '--window-size=800,900', '--virtual-time-budget=2000', '--dump-dom', `file://${file}`,
  ], { encoding: 'utf8', timeout: 30_000 });
  const m = html.match(/<pre id="measure">([\s\S]*?)<\/pre>/);
  if (!m) throw new Error('chrome did not emit measurements:\n' + html.slice(0, 500));
  return JSON.parse(m[1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&')) as {
    innerHeight: number; innerWidth: number; docScroll: number;
    pageClient: number; pageScroll: number; bodyOverflow: string; pageOverflow: string;
    page: { top: number; bottom: number; height: number; width?: number };
    bodyClient: number; bodyScroll: number; preClient: number; preScroll: number;
    preMax: string; preOverflow: string;
    reason: { top: number; bottom: number; height: number };
    footer: { top: number; bottom: number; height: number };
    lessBefore: { top: number; bottom: number };
    lessAfter: { top: number; bottom: number };
  };
}

describe('confirm window geometry at 380×620', () => {
  it('shows the blocked reason and the buttons without scrolling, and Show less is not under the footer', () => {
    const message = 'M'.repeat(982);
    const g = measure(message);
    // Headless --window-size includes browser UI, so the layout viewport is a bit
    // shorter than 620. The contract is about that viewport, not the OS window.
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
    expect(g.footer.top).toBeGreaterThan(g.reason.bottom - 1);
    expect(g.preMax).toBe('none');
    expect(g.preScroll).toBeLessThanOrEqual(g.preClient + 2);
    expect(g.bodyScroll).toBeGreaterThan(g.bodyClient + 40);
    expect(g.lessAfter.top).toBeGreaterThanOrEqual(0);
    expect(g.lessAfter.bottom).toBeLessThanOrEqual(g.footer.top + 0.5);
    expect(g.lessAfter.bottom).toBeLessThanOrEqual(g.innerHeight + 1);
  });
});
