/* 全部操作的表单:由 op-forms.js(从钱包序列化器类型自动生成的 schema)渲染。
 * 依赖 app.js 中的全局函数:$, log, guard, signer, resolveAccount, resolveAsset, submitOps。 */
'use strict';

const FORMS = window.BTS_OP_FORMS || { categories: [], lookup: { accounts: {}, assets: {} }, ops: [] };
const FORM_BY_ID = new Map(FORMS.ops.map((o) => [o.id, o]));
const FORM_BY_NAME = new Map(FORMS.ops.map((o) => [o.name, o]));
const RISK_TEXT = { normal: '普通', caution: '注意', high: '高风险' };

const ENUMS = {
  new_listing: [[0, '0 不在任何名单'], [1, '1 白名单'], [2, '2 黑名单'], [3, '3 白名单+黑名单']],
  target_type: [[0, '0 活期(liquid)'], [1, '1 锁定 180 天'], [2, '2 锁定 360 天'], [3, '3 锁定 720 天'], [4, '4 永久锁定']],
  auto_repay: [[0, '0 不自动还款'], [1, '1 到期全额自动还款'], [2, '2 到期按可用余额自动还款']],
  black_swan_response_method: [[0, '0 全局清算'], [1, '1 不清算'], [2, '2 个别清算到基金'], [3, '3 个别清算到订单']],
  operation_type: FORMS.ops.map((o) => [o.id, `${o.id} ${o.name} ${o.label}`]),
};
const PROTO_TYPE = {
  force_settlement: 4, committee_member: 5, witness: 6, limit_order: 7, call_order: 8, custom: 9, proposal: 10, operation_history: 11,
  withdraw_permission: 12, vesting_balance: 13, worker: 14, balance: 15, htlc: 16, custom_authority: 17, ticket: 18, liquidity_pool: 19,
  samet_fund: 20, credit_offer: 21, credit_deal: 22,
};

// ---------- helpers ----------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c) el.append(c);
  return el;
}
function fmtAmount(raw, precision) {
  let v = BigInt(raw); const neg = v < 0n; if (neg) v = -v;
  const s = v.toString().padStart(precision + 1, '0');
  const out = precision ? `${s.slice(0, -precision)}.${s.slice(-precision)}`.replace(/\.?0+$/, '') : s;
  return (neg ? '-' : '') + out;
}
function parseAmount(human, precision, label) {
  const s = String(human).trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`${label}: 金额格式不正确 "${s}"`);
  const neg = s.startsWith('-'); const [int, frac = ''] = s.replace('-', '').split('.');
  if (frac.length > precision) throw new Error(`${label}: 小数位超过资产精度 ${precision}`);
  const v = BigInt(int + frac.padEnd(precision, '0'));
  if (v > 9223372036854775807n) throw new Error(`${label}: 金额过大`);
  return (neg && v ? '-' : '') + v.toString();
}
const acctName = (id) => FORMS.lookup.accounts[id] || id;
const assetSym = (id) => (FORMS.lookup.assets[id] && FORMS.lookup.assets[id].symbol) || id;
async function acctId(input, label) {
  const s = String(input || '').trim();
  if (!s || s === '$ACCOUNT') return signer();
  try { return (await resolveAccount(s)).id; } catch (e) { throw new Error(`${label}: ${e.message}`); }
}
async function assetInfo(input, label) {
  const s = String(input || '').trim();
  if (!s) throw new Error(`${label}: 请填写资产`);
  try { return await resolveAsset(s); } catch (e) { throw new Error(`${label}: ${e.message}`); }
}
function replaceAccount(v, acct) {
  if (Array.isArray(v)) return v.map((x) => replaceAccount(x, acct));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, replaceAccount(x, acct)]));
  return v === '$ACCOUNT' ? acct : v;
}
const pad2 = (n) => String(n).padStart(2, '0');
/** UTC instant (ISO without Z, or Date) → datetime-local value in the browser's local timezone. */
function toLocalInput(iso) {
  const raw = iso instanceof Date ? iso : String(iso);
  const d = iso instanceof Date ? iso : new Date(/Z$|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : raw + 'Z');
  if (!Number.isFinite(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}
/** datetime-local (local wall clock) → BitShares UTC timestamp without Z. */
function fromLocalInput(value) {
  if (!value) return '';
  const d = new Date(value.length === 16 ? value + ':00' : value);
  if (!Number.isFinite(d.getTime())) throw new Error('时间格式不正确');
  return d.toISOString().slice(0, 19);
}
function defaultTime(name) {
  const days = /from|begin|start/.test(name) ? 1 : 30;
  return toLocalInput(new Date(Date.now() + days * 86400e3));
}
let uid = 0;

// ---------- widgets: each returns { el, read: async () => value } ----------
function widget(t, name, label, value) {
  const id = 'f' + (++uid);
  const lab = (extra) => h('label', { class: 'fl', for: id }, `${label}${extra || ''}`, h('span', { class: 'fn', text: name }));
  switch (t.k) {
    case 'none':
      return { el: null, read: async () => [] };
    case 'account': {
      const inp = h('input', { id, 'data-field': name, placeholder: value === '$ACCOUNT' || value === undefined ? '(留空 = 当前签名账户)' : '账户名或 1.2.x' });
      if (value && value !== '$ACCOUNT') inp.value = acctName(value);
      return { el: h('div', { class: 'f' }, lab(),  inp), read: () => acctId(inp.value, label) };
    }
    case 'asset': {
      const inp = h('input', { id, 'data-field': name, placeholder: '资产符号或 1.3.x' }); inp.value = value ? assetSym(value) : 'BTS';
      return { el: h('div', { class: 'f' }, lab(), inp), read: async () => (await assetInfo(inp.value, label)).id };
    }
    case 'amount': {
      const a = value || { amount: '0', asset_id: '1.3.0' };
      const info = FORMS.lookup.assets[a.asset_id];
      const amt = h('input', { id, 'data-field': name + '.amount', inputmode: 'decimal', placeholder: '数量(按资产精度)' });
      amt.value = info ? fmtAmount(a.amount, info.precision) : String(a.amount);
      const sym = h('input', { 'data-field': name + '.asset', placeholder: '资产' }); sym.value = assetSym(a.asset_id);
      return {
        el: h('div', { class: 'f' }, lab(' (数量 + 资产)'), h('div', { class: 'pair' }, amt, sym)),
        read: async () => { const as = await assetInfo(sym.value, label); return { amount: parseAmount(amt.value, as.precision, label), asset_id: as.id }; },
      };
    }
    case 'price': {
      const p = value || { base: { amount: '1', asset_id: '1.3.0' }, quote: { amount: '1', asset_id: '1.3.0' } };
      const b = widget({ k: 'amount' }, name + '.base', '基础 base', p.base);
      const q = widget({ k: 'amount' }, name + '.quote', '报价 quote', p.quote);
      return { el: h('fieldset', { class: 'sub' }, h('legend', {}, `${label} `, h('span', { class: 'fn', text: name })), b.el, q.el),
        read: async () => ({ base: await b.read(), quote: await q.read() }) };
    }
    case 'authority': {
      const a = value || { weight_threshold: 1, account_auths: [], key_auths: [], address_auths: [] };
      const th = h('input', { id, type: 'number', min: '0', 'data-field': name + '.weight_threshold' }); th.value = a.weight_threshold;
      const accs = h('textarea', { rows: 2, 'data-field': name + '.account_auths', placeholder: '每行:账户名或 1.2.x 权重' });
      accs.value = (a.account_auths || []).map(([i, w]) => `${replaceAccountDisplay(i)} ${w}`).join('\n');
      const keys = h('textarea', { rows: 2, 'data-field': name + '.key_auths', placeholder: '每行:公钥 权重' });
      keys.value = (a.key_auths || []).map(([k, w]) => `${k} ${w}`).join('\n');
      const addrs = h('textarea', { rows: 1, 'data-field': name + '.address_auths', placeholder: '每行:地址 权重(一般留空)' });
      addrs.value = (a.address_auths || []).map(([k, w]) => `${k} ${w}`).join('\n');
      const lines = (ta) => ta.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
        const m = /^(\S+)\s+(\d+)$/.exec(l); if (!m) throw new Error(`${label}: 每行应为 "名称 权重": ${l}`); return [m[1], Number(m[2])];
      });
      return {
        el: h('fieldset', { class: 'sub' }, h('legend', {}, `${label} `, h('span', { class: 'fn', text: name })),
          h('div', { class: 'f' }, h('label', { class: 'fl', for: id, text: '阈值 weight_threshold' }), th),
          h('div', { class: 'f' }, h('label', { class: 'fl', text: '账户权重 account_auths' }), accs),
          h('div', { class: 'f' }, h('label', { class: 'fl', text: '公钥权重 key_auths' }), keys),
          h('div', { class: 'f' }, h('label', { class: 'fl', text: '地址权重 address_auths' }), addrs)),
        read: async () => ({
          weight_threshold: Number(th.value),
          account_auths: await Promise.all(lines(accs).map(async ([n, w]) => [await acctId(n, label), w])),
          key_auths: lines(keys), address_auths: lines(addrs),
        }),
      };
    }
    case 'memo': {
      const inp = h('input', { id, 'data-field': name, placeholder: '明文备注(钱包用你的 memo 私钥加密),留空 = 不带备注', maxlength: '512' });
      return { el: h('div', { class: 'f' }, lab(), inp), read: async () => (inp.value ? inp.value : undefined), optionalSelf: true };
    }
    case 'optional': {
      if (t.inner.k === 'memo') return widget(t.inner, name, label, value);
      const cb = h('input', { type: 'checkbox', 'data-field': name + '.enabled' }); cb.checked = value !== undefined && value !== null;
      const inner = widget(t.inner, name, label, value);
      const box = h('div', { class: 'opt-body' }, inner.el); box.hidden = !cb.checked;
      cb.addEventListener('change', () => { box.hidden = !cb.checked; });
      return { el: h('div', { class: 'opt' }, h('label', { class: 'optl' }, cb, ` 填写「${label}」`, h('span', { class: 'fn', text: name + '(可选)' })), box),
        read: async () => (cb.checked ? inner.read() : undefined) };
    }
    case 'extension': {
      const v = value && !Array.isArray(value) ? value : {};
      const parts = t.fields.map((f) => [f.n, widget(f.t.k === 'memo' ? f.t : { k: 'optional', inner: f.t }, f.n, f.label, v[f.n])]);
      return { el: h('fieldset', { class: 'sub ext' }, h('legend', {}, `扩展字段 `, h('span', { class: 'fn', text: name + '(均为可选)' })), parts.map(([, w]) => w.el)),
        read: async () => { const o = {}; for (const [n, w] of parts) { const x = await w.read(); if (x !== undefined) o[n] = x; } return o; } };
    }
    case 'struct': {
      const v = value || {};
      const parts = t.fields.map((f) => [f.n, widget(f.t, f.n, f.label, v[f.n])]);
      return { el: h('fieldset', { class: 'sub' }, h('legend', {}, `${label} `, h('span', { class: 'fn', text: name })), parts.map(([, w]) => w.el)),
        read: async () => { const o = {}; for (const [n, w] of parts) { const x = await w.read(); if (x !== undefined) o[n] = x; } return o; } };
    }
    case 'accounts': case 'assets': case 'pubkeys': {
      const inp = h('input', { id, 'data-field': name, placeholder: t.k === 'pubkeys' ? '公钥,用逗号或空格分隔' : t.k === 'accounts' ? '账户名或 1.2.x,用逗号分隔,可留空' : '资产符号或 1.3.x,用逗号分隔,可留空' });
      inp.value = (value || []).map((x) => (t.k === 'accounts' ? replaceAccountDisplay(x) : t.k === 'assets' ? assetSym(x) : x)).join(', ');
      return { el: h('div', { class: 'f' }, lab(), inp), read: async () => {
        const items = inp.value.split(/[\s,，]+/).filter(Boolean);
        if (t.k === 'pubkeys') return items;
        if (t.k === 'accounts') return Promise.all(items.map((x) => acctId(x, label)));
        return Promise.all(items.map(async (x) => (await assetInfo(x, label)).id));
      } };
    }
    case 'int': {
      if (ENUMS[name]) {
        const sel = h('select', { id, 'data-field': name }, ENUMS[name].map(([v, l]) => h('option', { value: String(v), text: l })));
        sel.value = String(value ?? ENUMS[name][0][0]);
        return { el: h('div', { class: 'f' }, lab(), sel), read: async () => Number(sel.value) };
      }
      const inp = h('input', { id, type: 'number', min: '0', step: '1', 'data-field': name }); inp.value = value ?? 0;
      return { el: h('div', { class: 'f' }, lab(), inp), read: async () => {
        if (!/^\d+$/.test(inp.value)) throw new Error(`${label}: 需要非负整数`); return Number(inp.value);
      } };
    }
    case 'bigint': {
      const inp = h('input', { id, 'data-field': name, inputmode: 'numeric' }); inp.value = value ?? '0';
      return { el: h('div', { class: 'f' }, lab(' (整数,资产最小单位)'), inp), read: async () => {
        if (!/^-?\d+$/.test(inp.value.trim())) throw new Error(`${label}: 需要整数`); return inp.value.trim();
      } };
    }
    case 'bool': {
      const cb = h('input', { id, type: 'checkbox', 'data-field': name }); cb.checked = !!value;
      return { el: h('div', { class: 'f fb' }, h('label', { class: 'optl', for: id }, cb, ` ${label}`, h('span', { class: 'fn', text: name }))), read: async () => cb.checked };
    }
    case 'time': {
      const inp = h('input', { id, type: 'datetime-local', step: '1', 'data-field': name });
      inp.value = value ? toLocalInput(value) : defaultTime(name);
      return { el: h('div', { class: 'f' }, lab(' (本地时间,提交为 UTC)'), inp), read: async () => {
        if (!inp.value) throw new Error(`${label}: 请选择时间`);
        try { return fromLocalInput(inp.value); } catch (e) { throw new Error(`${label}: ${e.message}`); }
      } };
    }
    case 'oid': {
      const prefix = PROTO_TYPE[t.p] ? `1.${PROTO_TYPE[t.p]}.` : null;
      const inp = h('input', { id, 'data-field': name, placeholder: prefix ? `${prefix}x` : 'x.y.z' }); inp.value = value ?? '';
      return { el: h('div', { class: 'f' }, lab(prefix ? ` (${prefix}x)` : ''), inp), read: async () => {
        const s = inp.value.trim();
        if (prefix ? !s.startsWith(prefix) || !/^\d+\.\d+\.\d+$/.test(s) : !/^\d+\.\d+\.\d+$/.test(s)) throw new Error(`${label}: ID 格式应为 ${prefix || 'x.y.z'}x`);
        return s;
      } };
    }
    case 'pubkey': case 'string': case 'hex': {
      const big = name === 'description' || name === 'data';
      const inp = h(big ? 'textarea' : 'input', { id, 'data-field': name, rows: big ? 2 : undefined, placeholder: t.k === 'hex' ? '十六进制' : t.k === 'pubkey' ? 'BTS…' : '' });
      inp.value = value ?? '';
      return { el: h('div', { class: 'f' }, lab(t.k === 'hex' ? ' (hex)' : ''), inp), read: async () => inp.value.trim() };
    }
    case 'ops':
      return opsWidget(name, label, value);
    case 'json':
    default: {
      const ta = h('textarea', { id, class: 'json', rows: 4, 'data-field': name, spellcheck: 'false' });
      ta.value = JSON.stringify(value === undefined ? null : value, null, 2);
      return { el: h('div', { class: 'f' }, lab(' (JSON,结构较复杂,已预填示例)'), ta), read: async () => {
        let v; try { v = JSON.parse(ta.value); } catch (e) { throw new Error(`${label}: JSON 格式错误 ${e.message}`); }
        let acct = null; try { acct = signer(); } catch { /* */ }
        return acct ? replaceAccount(v, acct) : v;
      } };
    }
  }
}
function replaceAccountDisplay(v) { return v === '$ACCOUNT' ? '$ACCOUNT' : acctName(v); }

/** proposal_create.proposed_ops: build inner ops with the other ops' forms */
function opsWidget(name, label, value) {
  const list = h('div', { class: 'inner-ops', 'data-field': name });
  const items = [];
  const sel = h('select', { 'data-testid': 'inner-op-select' }, FORMS.ops.filter((o) => !o.virtual && o.name !== 'proposal_create')
    .map((o) => h('option', { value: o.name, text: `#${o.id} ${o.label} (${o.name})` })));
  function add(op, data) {
    const w = buildOpForm(op, data);
    const rm = h('button', { type: 'button', class: 'small', text: '移除' });
    const card = h('div', { class: 'inner-op', 'data-inner-op': op.name }, h('div', { class: 'inner-title' }, `内部操作:#${op.id} ${op.label} `, h('span', { class: 'fn', text: op.name }), ' ', rm), w.el);
    const item = { op, w, card };
    rm.addEventListener('click', () => { items.splice(items.indexOf(item), 1); card.remove(); });
    items.push(item); list.append(card);
  }
  for (const x of value || []) { const [id, d] = x.op || x; const op = FORM_BY_ID.get(Number(id)) || FORM_BY_NAME.get(id); if (op) add(op, d); }
  const addBtn = h('button', { type: 'button', text: '添加内部操作' });
  addBtn.addEventListener('click', () => { const op = FORM_BY_NAME.get(sel.value); add(op, op.sample); });
  return {
    el: h('fieldset', { class: 'sub' }, h('legend', {}, `${label} `, h('span', { class: 'fn', text: name })),
      h('p', { class: 'hint', text: '提案批准后才会执行的操作。每个内部操作使用与其单独表单相同的字段;最多 2100 个。' }), list, h('div', { class: 'row' }, sel, addBtn)),
    read: async () => {
      if (!items.length) throw new Error('提案至少需要 1 个内部操作');
      const out = [];
      for (const it of items) out.push([it.op.name, await it.w.read()]);
      return out;
    },
  };
}

function buildOpForm(op, data) {
  const v = data || {};
  const parts = op.schema.map((f) => [f.n, widget(f.t, f.n, f.label, v[f.n])]);
  return {
    el: h('div', { class: 'fields' }, parts.map(([, w]) => w.el)),
    read: async () => { const o = {}; for (const [n, w] of parts) { const x = await w.read(); if (x !== undefined) o[n] = x; } return o; },
  };
}

// ---------- page ----------
function renderOpCard(op) {
  const det = h('details', { class: `opform risk-${op.risk}`, id: `op-${op.name}`, 'data-op': op.name });
  const sum = h('summary', {}, h('b', { text: `#${op.id} ${op.label}` }), ' ', h('code', { text: op.name }), ' ',
    h('span', { class: `badge ${op.virtual ? 'virtual' : 'risk-' + op.risk}`, text: op.virtual ? '虚拟操作' : RISK_TEXT[op.risk] }));
  det.append(sum);
  if (op.virtual) {
    det.append(h('p', { class: 'note', text: '这是链上自动生成的虚拟操作(只会出现在账户历史里),不能由用户签名提交。钱包会拒绝签名;如需测试拒绝逻辑,请用下方“高级:原始 JSON”面板。' }));
    return det;
  }
  let built = false;
  det.addEventListener('toggle', () => {
    if (!det.open || built) return;
    built = true;
    const form = buildOpForm(op, op.sample);
    const pre = h('pre', { class: 'preview', hidden: true });
    const btnSign = h('button', { type: 'button', class: 'primary', 'data-testid': `form-sign-${op.name}`, text: '仅签名(不广播)' });
    const btnBc = h('button', { type: 'button', 'data-testid': `form-broadcast-${op.name}`, text: '签名并广播' });
    const btnPrev = h('button', { type: 'button', text: '预览 operations JSON' });
    const build = async () => [[op.name, await form.read()]];
    btnSign.addEventListener('click', guard(async () => submitOps(await build(), 'bts_signTransaction')));
    btnBc.addEventListener('click', guard(async () => submitOps(await build(), 'bts_signAndBroadcast')));
    btnPrev.addEventListener('click', guard(async () => { pre.textContent = JSON.stringify(await build(), null, 2); pre.hidden = false; }));
    det.append(h('div', { class: 'opbody' }, form.el, h('div', { class: 'row' }, btnSign, btnBc, btnPrev), pre));
  });
  return det;
}

function initForms() {
  const root = $('#op-forms');
  if (!root) return;
  const jump = $('#op-jump');
  const filter = $('#op-filter');
  const ops = [...FORMS.ops].sort((a, b) => a.id - b.id);
  for (const op of ops) root.append(renderOpCard(op));
  for (const o of ops) jump.append(h('option', { value: o.name, text: `#${o.id} ${o.name} — ${o.label}${o.virtual ? '(虚拟)' : ''}` }));
  jump.addEventListener('change', () => openOp(jump.value));
  filter.addEventListener('input', () => {
    const q = filter.value.trim().toLowerCase();
    for (const d of root.querySelectorAll('details.opform')) {
      const op = FORM_BY_NAME.get(d.dataset.op);
      d.hidden = !!q && !(`${op.id} ${op.name} ${op.label} ${op.category || ''}`.toLowerCase().includes(q));
    }
  });
  $('#op-count').textContent = `${FORMS.ops.filter((o) => !o.virtual).length} 种可提交 + ${FORMS.ops.filter((o) => o.virtual).length} 种虚拟`;
}
function openOp(name) {
  const d = document.getElementById(`op-${name}`);
  if (!d) return;
  d.open = true;
  d.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
window.openOp = openOp;
document.addEventListener('DOMContentLoaded', initForms);
