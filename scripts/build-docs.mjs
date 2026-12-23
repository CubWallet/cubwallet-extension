#!/usr/bin/env node
/**
 * Build the CubWallet developer docs (zh + en) into docs-dist/.
 * Zero npm dependencies: a small Markdown subset (headings, lists, tables,
 * fenced code, links, emphasis) plus templates filled from ops.ts / networks.ts.
 * Public network fields only; private registration endpoints in the network config are never read or written.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'docs');
const OUT = join(ROOT, 'docs-dist');
const LOGO = join(ROOT, 'static/brand/logo.png');

function parseFrontmatter(raw) {
  if (!raw.startsWith('---\n')) return { meta: {}, body: raw };
  const end = raw.indexOf('\n---\n', 4);
  if (end < 0) return { meta: {}, body: raw };
  const meta = {};
  for (const line of raw.slice(4, end).split('\n')) {
    const i = line.indexOf(':');
    if (i < 0) continue;
    meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: raw.slice(end + 5) };
}

/** Parse op(id, 'name', 'zh-label', ...) and { virtual: true } from ops.ts. */
function loadOps() {
  const text = readFileSync(join(ROOT, 'src/lib/ops.ts'), 'utf8');
  const re = /op\((\d+),\s*'([a-z0-9_]+)',\s*'([^']*)'/g;
  const matches = [...text.matchAll(re)];
  return matches.map((m, i) => {
    const from = m.index;
    const to = i + 1 < matches.length ? matches[i + 1].index : from + 2500;
    const virtual = /virtual:\s*true/.test(text.slice(from, to));
    return { id: Number(m[1]), name: m[2], labelZh: m[3], virtual };
  });
}

/** Public network fields only (id, label, chainId, prefix, coreSymbol, nodes). */
function loadNetworks() {
  const text = readFileSync(join(ROOT, 'src/lib/networks.ts'), 'utf8');
  function block(id) {
    const m = text.match(new RegExp(`${id}:\\s*\\{([\\s\\S]*?)\\n  \\},`));
    if (!m) throw new Error(`network ${id} not found`);
    const b = m[1];
    const str = (k) => {
      const x = b.match(new RegExp(`${k}:\\s*'([^']*)'`));
      if (!x) throw new Error(`${id}.${k} missing`);
      return x[1];
    };
    const nodes = [...b.matchAll(/'(wss?:[^']+)'/g)].map((x) => x[1]);
    return { id, label: str('label'), chainId: str('chainId'), prefix: str('prefix'), coreSymbol: str('coreSymbol'), nodes };
  }
  return [block('mainnet'), block('testnet')];
}

function opsTable(lang) {
  const isZh = lang === 'zh';
  const head = isZh
    ? '| 编号 | 名称 | 说明 | 可否签名 |\n| --- | --- | --- | --- |'
    : '| Id | Name | Description | Signable |\n| --- | --- | --- | --- |';
  const rows = loadOps().map((o) => {
    const sign = o.virtual
      ? (isZh ? '虚拟，不能签名' : 'Virtual, not signable')
      : (isZh ? '可以' : 'Yes');
    return `| ${o.id} | \`${o.name}\` | ${o.labelZh} | ${sign} |`;
  });
  return [head, ...rows].join('\n');
}

function networksTable(lang) {
  const isZh = lang === 'zh';
  const head = isZh
    ? '| 网络 | `network` | chain id | 地址前缀 | 核心资产 | 默认节点 |\n| --- | --- | --- | --- | --- | --- |'
    : '| Network | `network` | chain id | Address prefix | Core asset | Default nodes |\n| --- | --- | --- | --- | --- | --- |';
  const rows = loadNetworks().map((n) => {
    const label = isZh ? n.label : (n.id === 'mainnet' ? 'BitShares mainnet' : 'BitShares testnet');
    const nodes = n.nodes.map((u) => `\`${u}\``).join('<br>');
    return `| ${label} | \`${n.id}\` | \`${n.chainId}\` | \`${n.prefix}\` | \`${n.coreSymbol}\` (\`1.3.0\`) | ${nodes} |`;
  });
  return [head, ...rows].join('\n');
}

function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function inline(s) {
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => {
    codes.push('<code>' + escapeHtml(c) + '</code>');
    return `\u0000C${codes.length - 1}\u0000`;
  });
  s = escapeHtml(s);
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, t, h) => {
    const href = h.replace(/&amp;/g, '&');
    const ext = /^(https?:|mailto:|\/)/.test(href);
    const rel = ext && href.startsWith('http') ? ' target="_blank" rel="noreferrer noopener"' : '';
    return `<a href="${href}"${rel}>${t}</a>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:]|$)/g, '$1<em>$2</em>');
  s = s.replace(/\u0000C(\d+)\u0000/g, (_, i) => codes[Number(i)]);
  return s;
}

function slugify(title) {
  return title
    .replace(/`/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}\s._-]+/gu, '')
    .replace(/[\s]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'section';
}

function headingId(raw) {
  const m = raw.match(/\s*\{#([A-Za-z0-9_.:-]+)\}\s*$/);
  if (m) return { text: raw.slice(0, m.index).trim(), id: m[1] };
  return { text: raw.trim(), id: slugify(raw) };
}

function renderMarkdown(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const toc = [];
  let html = '';
  let i = 0;
  const flushPara = (buf) => {
    const t = buf.join('\n').trim();
    if (t) html += `<p>${inline(t).replace(/\n/g, '<br>')}</p>\n`;
    buf.length = 0;
  };

  while (i < lines.length) {
    const line = lines[i];

    if (line.startsWith('```')) {
      const lang = line.slice(3).trim();
      const buf = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) { buf.push(lines[i]); i++; }
      i++;
      const code = escapeHtml(buf.join('\n'));
      html += `<div class="code-block"><div class="code-bar"><span>${escapeHtml(lang || 'text')}</span><button type="button" class="copy" data-copy>Copy</button></div><pre><code>${code}</code></pre></div>\n`;
      continue;
    }

    if (/^\|/.test(line) && i + 1 < lines.length && /^\|?\s*:?-{3,}/.test(lines[i + 1])) {
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) { rows.push(lines[i]); i++; }
      const cells = (r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(rows[0]);
      const body = rows.slice(2).map(cells);
      html += '<div class="table-wrap"><table><thead><tr>' + head.map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>';
      for (const r of body) html += '<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>';
      html += '</tbody></table></div>\n';
      continue;
    }

    const hm = /^(#{1,3})\s+(.*)$/.exec(line);
    if (hm) {
      const level = hm[1].length;
      const { text, id } = headingId(hm[2]);
      if (level > 1) toc.push({ level, id, text: text.replace(/`/g, '') });
      html += `<h${level} id="${escapeHtml(id)}">${inline(text)}</h${level}>\n`;
      i++;
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      html += '<ul>\n';
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
        html += `<li>${inline(lines[i].replace(/^[-*]\s+/, ''))}</li>\n`;
        i++;
      }
      html += '</ul>\n';
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      html += '<ol>\n';
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        html += `<li>${inline(lines[i].replace(/^\d+\.\s+/, ''))}</li>\n`;
        i++;
      }
      html += '</ol>\n';
      continue;
    }

    if (line.startsWith('> ')) {
      const buf = [];
      while (i < lines.length && lines[i].startsWith('> ')) { buf.push(lines[i].slice(2)); i++; }
      html += `<blockquote>${inline(buf.join(' '))}</blockquote>\n`;
      continue;
    }

    if (!line.trim()) { i++; continue; }
    const buf = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s+|```|\||[-*]\s+|\d+\.\s+|> )/.test(lines[i])) {
      buf.push(lines[i]);
      i++;
    }
    flushPara(buf);
  }
  return { html, toc };
}

function loadPages(lang) {
  const dir = join(SRC, lang);
  const pages = readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => {
    const { meta, body } = parseFrontmatter(readFileSync(join(dir, f), 'utf8'));
    const slug = basename(f, '.md');
    let filled = body.replaceAll('{{OPS_TABLE}}', opsTable(lang)).replaceAll('{{NETWORKS_TABLE}}', networksTable(lang));
    return { slug, file: slug === 'index' ? 'index.html' : `${slug}.html`, meta, body: filled, lang };
  });
  pages.sort((a, b) => Number(a.meta.order || 99) - Number(b.meta.order || 99));
  return pages;
}

function hrefFor(page, lang) {
  const prefix = lang === 'en' ? '/docs/en/' : '/docs/';
  return prefix + page.file;
}

const CSS = `/* CubWallet developer docs — layout inspired by a typical API docs sidebar + article. */
:root {
  --bg: #0b0d12;
  --bg2: #12151c;
  --bg3: #1a1e28;
  --fg: #eceef3;
  --muted: #9aa3b5;
  --line: #2a3040;
  --accent: #7c8cff;
  --accent2: #5b6cf0;
  --code-bg: #0a0c10;
  --ok: #3dd68c;
  --sidebar-w: 260px;
  --top: 56px;
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font: 16px/1.65 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; background: var(--bg); color: var(--fg); }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
code, kbd { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .9em; background: var(--bg3); padding: .1em .35em; border-radius: 4px; }
pre code { background: none; padding: 0; font-size: 13px; line-height: 1.55; }
.topbar { position: sticky; top: 0; z-index: 20; height: var(--top); display: flex; align-items: center; gap: 16px; padding: 0 20px; background: rgba(11,13,18,.92); backdrop-filter: blur(10px); border-bottom: 1px solid var(--line); }
.topbar .brand { display: flex; align-items: center; gap: 8px; color: var(--fg); font-weight: 700; text-decoration: none; }
.topbar .brand img { width: 28px; height: 28px; }
.topbar nav { display: flex; gap: 16px; margin-left: 12px; }
.topbar nav a { color: var(--muted); font-size: 14px; }
.topbar nav a:hover, .topbar nav a[aria-current] { color: var(--fg); text-decoration: none; }
.topbar .sp { flex: 1; }
.topbar .tools { display: flex; gap: 8px; align-items: center; }
.topbar button, .lang { background: var(--bg3); color: var(--fg); border: 1px solid var(--line); border-radius: 8px; padding: 6px 10px; font: inherit; font-size: 13px; cursor: pointer; }
.topbar button:hover, .lang:hover { border-color: var(--accent); }
.shell { display: grid; grid-template-columns: var(--sidebar-w) minmax(0, 1fr); min-height: calc(100vh - var(--top)); }
.sidebar { border-right: 1px solid var(--line); background: var(--bg2); padding: 20px 0 40px; position: sticky; top: var(--top); height: calc(100vh - var(--top)); overflow: auto; }
.sidebar h2 { margin: 0 20px 8px; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
.sidebar a { display: block; padding: 6px 20px; color: var(--muted); font-size: 14px; border-left: 2px solid transparent; }
.sidebar a:hover { color: var(--fg); text-decoration: none; background: var(--bg3); }
.sidebar a.active { color: var(--fg); border-left-color: var(--accent); background: rgba(124,140,255,.08); font-weight: 600; }
.content { max-width: 860px; padding: 32px 40px 80px; }
.content h1 { font-size: 32px; line-height: 1.2; margin: 0 0 16px; letter-spacing: -.02em; }
.content h2 { font-size: 22px; margin: 40px 0 12px; padding-top: 8px; border-top: 1px solid var(--line); }
.content h2:first-of-type { border-top: 0; }
.content h3 { font-size: 17px; margin: 28px 0 8px; }
.content p, .content li { color: #d5d8e0; }
.content .lead { font-size: 18px; color: var(--muted); }
.table-wrap { overflow: auto; margin: 16px 0 24px; border: 1px solid var(--line); border-radius: 10px; }
table { border-collapse: collapse; width: 100%; font-size: 14px; }
th, td { padding: 8px 12px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
th { background: var(--bg3); color: var(--muted); font-weight: 600; }
tr:last-child td { border-bottom: 0; }
td code { word-break: break-all; }
.code-block { margin: 16px 0 24px; border: 1px solid var(--line); border-radius: 10px; overflow: hidden; background: var(--code-bg); }
.code-bar { display: flex; align-items: center; justify-content: space-between; padding: 6px 10px; background: var(--bg3); color: var(--muted); font-size: 12px; }
.code-bar .copy { background: transparent; color: var(--muted); border: 1px solid var(--line); border-radius: 6px; padding: 2px 8px; cursor: pointer; font: inherit; font-size: 12px; }
.code-bar .copy:hover { color: var(--fg); }
pre { margin: 0; padding: 14px 16px; overflow: auto; }
blockquote { margin: 16px 0; padding: 8px 14px; border-left: 3px solid var(--accent); background: var(--bg2); color: var(--muted); }
.toc { margin: 8px 0 28px; padding: 12px 16px; background: var(--bg2); border: 1px solid var(--line); border-radius: 10px; font-size: 14px; }
.toc b { display: block; margin-bottom: 6px; color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .06em; }
.toc a { display: block; color: var(--fg); padding: 2px 0; }
.toc a.l3 { padding-left: 14px; color: var(--muted); }
.footer { margin-top: 48px; padding-top: 16px; border-top: 1px solid var(--line); color: var(--muted); font-size: 13px; display: flex; gap: 16px; flex-wrap: wrap; }
@media (max-width: 860px) {
  .shell { grid-template-columns: 1fr; }
  .sidebar { position: relative; top: 0; height: auto; max-height: 40vh; }
  .content { padding: 24px 18px 60px; }
  .topbar nav { display: none; }
}
`;

const JS = `(() => {
  document.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const code = btn.closest('.code-block')?.querySelector('code')?.innerText || '';
      try { await navigator.clipboard.writeText(code); btn.textContent = 'Copied'; }
      catch { btn.textContent = 'Failed'; }
      setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
    });
  });
})();
`;

function layout({ lang, page, pages, article, toc, title, description }) {
  const otherLang = lang === 'zh' ? 'en' : 'zh';
  const otherHref = (otherLang === 'en' ? '/docs/en/' : '/docs/') + page.file;
  const langLabel = lang === 'zh' ? 'English' : '中文';
  const home = lang === 'zh' ? '/docs/' : '/docs/en/';
  const siteName = 'CubWallet Docs';
  const navLinks = pages.map((p) => {
    const active = p.slug === page.slug ? ' class="active" aria-current="page"' : '';
    return `<a href="${hrefFor(p, lang)}"${active}>${escapeHtml(p.meta.nav || p.meta.title || p.slug)}</a>`;
  }).join('\n');
  const tocHtml = toc.length
    ? `<nav class="toc"><b>${lang === 'zh' ? '本页目录' : 'On this page'}</b>${toc.map((t) => `<a class="l${t.level}" href="#${escapeHtml(t.id)}">${escapeHtml(t.text)}</a>`).join('')}</nav>`
    : '';
  const footerNote = lang === 'zh'
    ? '本文档只描述扩展里已经实现的接口，以源码为准。'
    : 'These pages describe only the API the extension already implements, as read from the source.';
  return `<!doctype html>
<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · ${siteName}</title>
<meta name="description" content="${escapeHtml(description || '')}">
<link rel="icon" href="/docs/logo.png">
<link rel="stylesheet" href="/docs/assets/docs.css">
<link rel="alternate" hreflang="${otherLang === 'zh' ? 'zh-CN' : 'en'}" href="${otherHref}">
<link rel="alternate" hreflang="${lang === 'zh' ? 'zh-CN' : 'en'}" href="${hrefFor(page, lang)}">
</head>
<body>
<header class="topbar">
  <a class="brand" href="${home}"><img src="/docs/logo.png" alt="">CubWallet <span style="font-weight:500;color:var(--muted);margin-left:4px">${lang === 'zh' ? '开发者文档' : 'Docs'}</span></a>
  <nav>
    <a href="/">${lang === 'zh' ? '官网' : 'Home'}</a>
    <a href="/trade/">${lang === 'zh' ? '交易' : 'Trade'}</a>
    <a href="/test-dapp/">${lang === 'zh' ? 'dApp 测试页' : 'Test dApp'}</a>
    <a href="https://github.com/CubWallet/cubwallet-extension" target="_blank" rel="noreferrer noopener">GitHub</a>
  </nav>
  <span class="sp"></span>
  <div class="tools">
    <a class="lang" href="${otherHref}" hreflang="${otherLang}">${langLabel}</a>
  </div>
</header>
<div class="shell">
  <aside class="sidebar">
    <h2>${lang === 'zh' ? '文档' : 'Documentation'}</h2>
    ${navLinks}
  </aside>
  <main class="content">
    ${tocHtml}
    ${article}
    <div class="footer">
      <span>${footerNote}</span>
      <a href="https://github.com/CubWallet/cubwallet-extension">GitHub</a>
      <a href="/test-dapp/">${lang === 'zh' ? '打开测试页' : 'Open the test dApp'}</a>
    </div>
  </main>
</div>
<script src="/docs/assets/docs.js"></script>
</body>
</html>`;
}

if (existsSync(OUT)) rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'assets'), { recursive: true });
mkdirSync(join(OUT, 'en'), { recursive: true });
writeFileSync(join(OUT, 'assets/docs.css'), CSS);
writeFileSync(join(OUT, 'assets/docs.js'), JS);
copyFileSync(LOGO, join(OUT, 'logo.png'));
copyFileSync(join(SRC, 'typings/bitshares-provider.d.ts'), join(OUT, 'bitshares-provider.d.ts'));
copyFileSync(join(SRC, 'typings/bitshares-provider.d.ts'), join(OUT, 'en/bitshares-provider.d.ts'));

for (const lang of ['zh', 'en']) {
  const pages = loadPages(lang);
  const dir = lang === 'en' ? join(OUT, 'en') : OUT;
  mkdirSync(dir, { recursive: true });
  for (const page of pages) {
    const { html, toc } = renderMarkdown(page.body);
    const out = layout({
      lang, page, pages, article: html, toc,
      title: page.meta.title || page.slug,
      description: page.meta.description || '',
    });
    writeFileSync(join(dir, page.file), out);
  }
}

// simple 404 that points back to the docs home
writeFileSync(join(OUT, '404.html'), `<!doctype html><meta charset="utf-8"><title>Not found</title><meta http-equiv="refresh" content="0; url=/docs/"><p><a href="/docs/">CubWallet Docs</a></p>`);

const nZh = loadPages('zh').length;
const nEn = loadPages('en').length;
const nOps = loadOps().length;
const nNet = loadNetworks().length;
if (nZh !== nEn) throw new Error(`zh/en page count mismatch: ${nZh} vs ${nEn}`);
if (nOps !== 78) throw new Error(`expected 78 ops, got ${nOps}`);
if (nNet !== 2) throw new Error('expected 2 networks');
// Safety: reject a known private registration host if it ever appears in the output.
const scanned = readdirSync(OUT, { recursive: true }).filter((f) => typeof f === 'string' && /\.(html|css|js|d\.ts|md)$/.test(f));
for (const f of scanned) {
  const t = readFileSync(join(OUT, f), 'utf8');
  if (/43\.167\.238\.79/.test(t)) {
    throw new Error(`forbidden token in docs-dist/${f}`);
  }
}
console.log(`docs-dist: ${nZh} zh pages, ${nEn} en pages, ${nOps} ops, ${nNet} networks`);
