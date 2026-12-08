/**
 * Confirm screens keep the action buttons on screen. The document itself does not
 * grow; the screen body is the scrollport. jsdom does not implement flex, so this
 * drives headless Chromium against the real stylesheet.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const css = join(root, 'static/styles.css');
const chrome = process.env.CHROME ?? '/usr/bin/google-chrome';
const TALL = '<p>签名前预览</p>'.repeat(40) + '<p>减少 1.5 BTS（转账 1 BTS，含手续费 0.5 BTS）</p>'.repeat(8);

function measure(html: string, window: string) {
  const dir = mkdtempSync(join(tmpdir(), 'cub-confirm-'));
  const file = join(dir, 'index.html');
  writeFileSync(file, html);
  const dumped = execFileSync(chrome, [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    `--window-size=${window}`, '--virtual-time-budget=2000', '--dump-dom', `file://${file}`,
  ], { encoding: 'utf8', timeout: 30_000 });
  const m = dumped.match(/<pre id="measure">([\s\S]*?)<\/pre>/);
  if (!m) throw new Error('chrome did not emit measurements:\n' + dumped.slice(0, 600));
  return JSON.parse(m[1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')) as {
    docClientH: number; docScrollH: number;
    bodyClientH: number; bodyScrollH: number;
    footerTop: number; footerBottom: number; footerH: number;
    viewBottom: number; wallTop: number | null;
  };
}

const SCRIPT = `<script>
function box(el){const r=el.getBoundingClientRect();return r;}
addEventListener('load',()=>setTimeout(()=>{
  const doc=document.documentElement;
  const body=document.querySelector('[data-scroll]');
  const footer=document.querySelector('[data-footer]');
  const view=document.querySelector('[data-view]')||doc;
  const wall=document.querySelector('[data-wall]');
  const fb=box(footer), vb=box(view);
  const pre=document.createElement('pre');
  pre.id='measure';
  pre.textContent=JSON.stringify({
    docClientH:doc.clientHeight, docScrollH:doc.scrollHeight,
    bodyClientH:body.clientHeight, bodyScrollH:body.scrollHeight,
    footerTop:fb.top, footerBottom:fb.bottom, footerH:fb.height,
    viewBottom:vb.bottom,
    wallTop:wall?box(wall).top:null,
  });
  document.body.appendChild(pre);
},50));
</script>`;

describe('confirm pages pin the buttons and scroll inside', () => {
  it('does not grow the popup document when the transfer preview is tall', () => {
    const html = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="file://${css}">
<style>html,body.popup{height:100%!important;max-height:100%!important;min-height:0!important}</style></head>
<body class="popup"><div id="root"><div class="app"><div class="app-col"><div>
  <div class="screen send-flow" data-view>
    <div class="page-header"><h1>确认</h1></div>
    <div class="screen-body send-body" data-scroll>${TALL}</div>
    <div class="send-footer" data-footer><button type="button">取消</button><button type="button" class="primary">确认</button></div>
  </div>
</div></div></div></div>${SCRIPT}</body></html>`;
    const g = measure(html, '360,640');
    expect(g.docScrollH).toBeLessThanOrEqual(g.docClientH + 2);
    expect(g.bodyScrollH).toBeGreaterThan(g.bodyClientH + 40);
    expect(g.footerH).toBeGreaterThan(30);
    expect(g.footerBottom).toBeLessThanOrEqual(g.viewBottom + 1);
    expect(g.footerTop).toBeGreaterThan(g.viewBottom - 120);
  });

  it('keeps 签名并广播 fully visible on a 900px full-page security confirm', () => {
    const html = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="file://${css}">
<style>html,body.full{height:100%!important;max-height:100%!important;min-height:0!important;overflow:hidden}</style></head>
<body class="full"><div class="app"><div class="full-top" style="height:72px"></div><div class="full-stage"><div class="app-col" data-view>
  <div class="screen confirm-cover">
    <div class="page-header"><h1>确认修改账户权限</h1></div>
    <div class="screen-body" data-scroll>${TALL}</div>
    <div class="approval-footer" data-footer><button type="button">返回</button><button type="button" class="primary">签名并广播</button></div>
  </div>
</div></div></div>${SCRIPT}</body></html>`;
    const g = measure(html, '1100,940');
    expect(g.docScrollH).toBeLessThanOrEqual(g.docClientH + 2);
    expect(g.bodyScrollH).toBeGreaterThan(g.bodyClientH + 40);
    expect(g.footerH).toBeGreaterThan(30);
    expect(g.footerBottom).toBeLessThanOrEqual(g.viewBottom + 1);
    expect(g.footerTop).toBeGreaterThanOrEqual(g.viewBottom - g.footerH - 4);
  });

  it('scrolls the dApp approval body and keeps the footer in the window', () => {
    const html = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="file://${css}">
<style>html,body.approval{width:380px!important;height:620px!important;max-height:620px!important}</style></head>
<body class="approval"><div id="root"><div class="approval-page" data-view>
  <div class="approval-body" data-scroll>${TALL}</div>
  <div class="approval-footer" data-footer><button type="button">拒绝</button><button type="button" class="primary">签名并广播</button></div>
</div></div>${SCRIPT}</body></html>`;
    const g = measure(html, '800,720');
    expect(g.docScrollH).toBeLessThanOrEqual(g.docClientH + 2);
    expect(g.bodyScrollH).toBeGreaterThan(g.bodyClientH + 40);
    expect(g.footerBottom).toBeLessThanOrEqual(g.viewBottom + 1);
    expect(g.footerH).toBeGreaterThan(30);
  });

  it.each(['400,680', '1280,720', '1200,900'])('keeps the dApp risk-wall buttons inside the %s viewport', (window) => {
    const html = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="file://${css}"></head>
<body class="approval"><div id="root"><div class="approval-page" data-view>
  <div class="risk-wall" data-wall>
    <div class="risk-wall-body" data-scroll>
      <h1>高风险操作 High-risk operation</h1>
      ${TALL}
      <p>Gives active authority to account init0. Removes key BTS72 from active.</p>
    </div>
    <div class="row" data-footer><button type="button">拒绝 Reject</button><button type="button" class="primary">签名并广播 Sign</button></div>
  </div>
</div></div>${SCRIPT}</body></html>`;
    const g = measure(html, window);
    expect(g.wallTop ?? 0).toBeGreaterThanOrEqual(-1);
    expect(g.footerTop).toBeGreaterThanOrEqual(-1);
    expect(g.footerBottom).toBeLessThanOrEqual(g.docClientH + 1);
    expect(g.footerH).toBeGreaterThan(30);
    expect(g.footerBottom - g.footerTop).toBeGreaterThan(30);
    expect(g.bodyScrollH).toBeGreaterThan(g.bodyClientH + 20);
  });
});
