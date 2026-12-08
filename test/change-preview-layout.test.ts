/**
 * The pre-sign preview sits in the 360px popup and in the wide full-page column.
 * jsdom does not implement flex layout, so this drives headless Chromium
 * against the real stylesheet.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const css = join(root, 'static/styles.css');
const chrome = process.env.CHROME ?? '/usr/bin/google-chrome';

const CARD = `
<section class="change-preview" data-testid="change-preview">
  <h2 class="change-preview-title">签名前预览</h2>
  <div class="change-lock" data-testid="preview-lock">移除了自己的 owner 密钥，修改后本钱包将无法再控制这个账户。公钥 BTS6MRyAjQq8ud7hVNYcfnVPJqcVpscN5So8BhtHuGYqET5GDW5CV 不再有效。</div>
  <div class="change-short" data-testid="preview-insufficient">余额不足，交易会失败（BTS 需要 2.5，当前 1）</div>
  <div class="change-kicker">余额变化</div>
  <ul class="change-lines">
    <li class="change-line out" data-testid="preview-out">冻结 10.01 BTS（挂单卖出 10 BTS，含手续费 0.01 BTS）</li>
    <li class="change-line in" data-testid="preview-in">最多增加 0.6 CNY（挂单，视成交而定）</li>
  </ul>
  <div data-testid="preview-later"><div class="change-kicker">提案通过后才会发生</div>
    <ul class="change-lines"><li class="change-line out">减少 1.2 BTS（转账 1 BTS，含手续费 0.2 BTS）</li></ul>
  </div>
</section>
<div class="op" data-testid="op-details"><div class="op-title">#1 转账 transfer</div><div class="summary">明细仍然留在预览下面</div></div>`;

function page(mode: 'popup' | 'full'): string {
  const shell = mode === 'popup'
    ? `<body class="popup"><div class="screen confirm-cover"><div class="screen-body">${CARD}</div></div>`
    : `<body class="full"><div class="app"><div class="full-stage"><div class="app-col"><div class="screen confirm-cover"><div class="screen-body">${CARD}</div></div></div></div></div>`;
  const constrain = mode === 'popup'
    ? '<style>html,body.popup{width:360px!important;max-width:360px!important}body.popup .confirm-cover{position:relative;width:360px;inset:auto}</style>'
    : '';
  return `<!doctype html><html data-measure="${mode}"><head><meta charset="utf-8"><link rel="stylesheet" href="file://${css}">${constrain}</head>
${shell}
<script>
function box(el){const r=el.getBoundingClientRect();return {top:r.top,left:r.left,width:r.width,right:r.right};}
addEventListener('load',()=>setTimeout(()=>{
  const doc=document.documentElement;
  const preview=document.querySelector('[data-testid=change-preview]');
  const out=document.querySelector('[data-testid=preview-out]');
  const inn=document.querySelector('[data-testid=preview-in]');
  const lock=document.querySelector('[data-testid=preview-lock]');
  const details=document.querySelector('[data-testid=op-details]');
  const outStyle=getComputedStyle(out);
  const inStyle=getComputedStyle(inn);
  const payload={
    mode:document.documentElement.getAttribute('data-measure'),
    docClient:doc.clientWidth,
    docScroll:doc.scrollWidth,
    previewClient:preview.clientWidth,
    previewScroll:preview.scrollWidth,
    preview:box(preview),
    lock:box(lock),
    details:box(details),
    outColor:outStyle.color,
    inColor:inStyle.color,
    lockBg:getComputedStyle(lock).backgroundColor,
  };
  const pre=document.createElement('pre');
  pre.id='measure';
  pre.textContent=JSON.stringify(payload);
  document.body.appendChild(pre);
},50));
</script>
</body></html>`;
}

function measure(mode: 'popup' | 'full') {
  const dir = mkdtempSync(join(tmpdir(), 'cub-preview-'));
  const file = join(dir, 'index.html');
  writeFileSync(file, page(mode));
  const window = mode === 'popup' ? '360,700' : '1280,900';
  const html = execFileSync(chrome, [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    `--window-size=${window}`, '--virtual-time-budget=2000', '--dump-dom', `file://${file}`,
  ], { encoding: 'utf8', timeout: 30_000 });
  const m = html.match(/<pre id="measure">([\s\S]*?)<\/pre>/);
  if (!m) throw new Error('chrome did not emit measurements:\n' + html.slice(0, 800));
  return JSON.parse(m[1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')) as {
    docClient: number; docScroll: number;
    previewClient: number; previewScroll: number;
    preview: { top: number; left: number; width: number; right: number };
    lock: { top: number; width: number };
    details: { top: number };
    outColor: string; inColor: string; lockBg: string;
  };
}

describe('pre-sign preview layout', () => {
  it('fits the popup width, keeps red and green amounts, and stays above the operation details', () => {
    const g = measure('popup');
    expect(g.docScroll).toBeLessThanOrEqual(g.docClient + 1);
    expect(g.previewScroll).toBeLessThanOrEqual(g.previewClient + 1);
    expect(g.preview.width).toBeGreaterThan(250);
    expect(g.preview.width).toBeLessThanOrEqual(360);
    expect(g.preview.left).toBeGreaterThanOrEqual(0);
    expect(g.preview.right).toBeLessThanOrEqual(g.docClient + 1);
    expect(g.details.top).toBeGreaterThan(g.preview.top + 40);
    expect(g.lock.top).toBeGreaterThan(g.preview.top);
    expect(g.outColor).not.toBe(g.inColor);
    expect(g.lockBg).not.toBe('rgba(0, 0, 0, 0)');
  });

  it('fits the full-page column without a horizontal scrollbar', () => {
    const g = measure('full');
    expect(g.docScroll).toBeLessThanOrEqual(g.docClient + 1);
    expect(g.previewScroll).toBeLessThanOrEqual(g.previewClient + 1);
    expect(g.preview.width).toBeGreaterThan(400);
    expect(g.details.top).toBeGreaterThan(g.preview.top + 40);
    expect(g.outColor).not.toBe(g.inColor);
  });
});
