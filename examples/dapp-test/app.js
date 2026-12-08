/* CubWallet dApp 测试页 —— 纯原生 JS,无构建步骤。
 * 只把 operations 交给钱包;手续费、引用区块、过期时间由钱包补全并弹审批窗口。
 * 本页另外直连一个公共节点(只读)做:账户名→ID、资产符号→ID/精度、查询挂单。 */
'use strict';

const NODES = {
  // 与钱包内置列表一致;连接后会核对 get_chain_id
  '4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8': {
    name: 'mainnet', label: 'BitShares 主网',
    urls: ['wss://api.bitshares.dev', 'wss://api.bts.mobi/ws', 'wss://dex.iobanker.com/ws', 'wss://node.xbts.io/ws', 'wss://api.dex.trading/'],
  },
  '39f5e2ede1f8bc1a3a54a7914414e3779e33193f1f5693510e73cb7a87617447': {
    name: 'testnet', label: 'BitShares 测试网',
    urls: ['wss://testnet.dex.trading/', 'wss://testnet.xbts.io/ws'],
  },
};

const $ = (sel) => document.querySelector(sel);
const state = { provider: null, chainId: null, network: null, accounts: [], node: null, assetCache: new Map() };

// ---------------- 日志 ----------------
function log(kind, msg, data) {
  const el = document.createElement('div');
  el.className = 'entry ' + kind;
  const t = document.createElement('span'); t.className = 't'; t.textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  const m = document.createElement('span'); m.className = 'm'; m.textContent = msg;
  el.append(t, m);
  if (data !== undefined) {
    const pre = document.createElement('div');
    pre.textContent = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
    el.append(pre);
  }
  $('#log').prepend(el);
  if (kind === 'event') logEvent(msg, data);
}
function logEvent(msg, data) {
  const box = $('#event-log');
  if (!box) return;
  if (box.dataset.empty !== '0') { box.replaceChildren(); box.dataset.empty = '0'; }
  const el = document.createElement('div');
  el.className = 'event-item';
  const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  el.textContent = time + '  ' + msg + (data !== undefined ? '\n' + (typeof data === 'string' ? data : JSON.stringify(data, null, 2)) : '');
  box.prepend(el);
}
function setIO(req, res, err) {
  const pretty = (v) => v === undefined ? '' : (typeof v === 'string' ? v : JSON.stringify(v, null, 2));
  if (req !== undefined && $('#last-request')) $('#last-request').textContent = pretty(req) || '(空)';
  if (res !== undefined && $('#last-response')) {
    $('#last-response').textContent = pretty(res) || '(无返回值)';
    $('#last-response').className = 'ok-pre';
  }
  if (err !== undefined && $('#last-error')) {
    $('#last-error').textContent = err || '(无)';
    $('#last-error').className = err ? 'err-pre has-err' : 'err-pre';
  }
  if (err && $('#last-response')) {
    $('#last-response').textContent = '(失败)';
    $('#last-response').className = 'err-pre';
  }
}
const errMsg = (e) => (e && e.message) || String(e);

// ---------------- 只读节点(用于名称/资产解析) ----------------
class NodeClient {
  constructor(urls, chainId) { this.urls = urls; this.chainId = chainId; this.ws = null; this.seq = 0; this.pending = new Map(); this.url = null; this.connecting = null; }
  async connect() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      let last;
      for (const url of this.urls) {
        try {
          await this._open(url);
          const cid = await this._raw('get_chain_id', []);
          if (cid !== this.chainId) throw new Error(`chainId 不匹配: ${cid}`);
          this.url = url; $('#node-url').textContent = url;
          return;
        } catch (e) { last = e; try { this.ws && this.ws.close(); } catch {} this.ws = null; }
      }
      throw new Error('所有公共节点都连接失败: ' + errMsg(last));
    })();
    try { await this.connecting; } finally { this.connecting = null; }
  }
  _open(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const timer = setTimeout(() => { ws.close(); reject(new Error('连接超时 ' + url)); }, 8000);
      ws.onopen = () => { clearTimeout(timer); this.ws = ws; resolve(); };
      ws.onerror = () => { clearTimeout(timer); reject(new Error('连接失败 ' + url)); };
      ws.onclose = () => { for (const p of this.pending.values()) p.reject(new Error('节点连接已断开')); this.pending.clear(); if (this.ws === ws) this.ws = null; };
      ws.onmessage = (ev) => {
        let d; try { d = JSON.parse(ev.data); } catch { return; }
        const p = this.pending.get(d.id); if (!p) return;
        this.pending.delete(d.id);
        d.error ? p.reject(new Error(d.error.message || JSON.stringify(d.error))) : p.resolve(d.result);
      };
    });
  }
  _raw(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('节点请求超时: ' + method)); }, 15000);
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      this.ws.send(JSON.stringify({ id, method: 'call', params: ['database', method, params] }));
    });
  }
  async call(method, params) { await this.connect(); return this._raw(method, params); }
  close() { try { this.ws && this.ws.close(); } catch {} this.ws = null; }
}

function node() {
  if (!state.chainId || !NODES[state.chainId]) throw new Error('未知网络,无法查询节点');
  if (!state.node || state.node.chainId !== state.chainId) {
    if (state.node) state.node.close();
    state.node = new NodeClient(NODES[state.chainId].urls, state.chainId);
  }
  return state.node;
}

async function resolveAccount(input) {
  const s = String(input).trim();
  if (/^1\.2\.\d+$/.test(s)) {
    const [obj] = await node().call('get_objects', [[s]]);
    if (!obj) throw new Error(`账户 ${s} 不存在`);
    return { id: obj.id, name: obj.name };
  }
  if (!/^[a-z][a-z0-9.-]{0,62}$/.test(s)) throw new Error(`账户名格式不正确: ${s}`);
  const acc = await node().call('get_account_by_name', [s]);
  if (!acc) throw new Error(`账户 ${s} 不存在`);
  return { id: acc.id, name: acc.name };
}

async function resolveAsset(input) {
  const s = String(input).trim();
  const key = state.chainId + ':' + s.toUpperCase();
  if (state.assetCache.has(key)) return state.assetCache.get(key);
  let a;
  if (/^1\.3\.\d+$/.test(s)) [a] = await node().call('get_objects', [[s]]);
  else [a] = await node().call('lookup_asset_symbols', [[s.toUpperCase()]]);
  if (!a) throw new Error(`资产 ${s} 不存在`);
  const info = { id: a.id, symbol: a.symbol, precision: a.precision };
  state.assetCache.set(key, info); state.assetCache.set(state.chainId + ':' + a.id, info);
  return info;
}

/** "1.2345" + precision → 整数字符串(全程字符串/BigInt,无浮点误差) */
function toInteger(human, precision) {
  const s = String(human).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`金额格式不正确: ${s}`);
  const [int, frac = ''] = s.split('.');
  if (frac.length > precision) throw new Error(`小数位超过资产精度 ${precision}`);
  const v = BigInt(int + frac.padEnd(precision, '0'));
  if (v <= 0n) throw new Error('金额必须大于 0');
  if (v > 9223372036854775807n) throw new Error('金额过大');
  return v.toString();
}
function fromInteger(amount, precision) {
  const s = BigInt(amount).toString().padStart(precision + 1, '0');
  return precision ? `${s.slice(0, -precision)}.${s.slice(-precision)}`.replace(/\.?0+$/, '') : s;
}

// ---------------- 提供者 ----------------
function setProviderStatus(found) {
  const el = $('#provider-status');
  el.textContent = found ? '已检测到 window.bitshares ✅' : '未检测到 window.bitshares ❌(请安装/启用 CubWallet 小熊钱包扩展,并用 http://localhost 或 https 打开本页)';
  el.className = found ? 'ok-text' : 'err-text';
  for (const b of document.querySelectorAll('button')) if (b.id !== 'btn-clear') b.disabled = !found;
}

async function request(method, params) {
  if (!state.provider) throw new Error('未检测到钱包');
  const payload = params === undefined ? { method } : { method, params };
  setIO(payload, undefined, '');
  log('', `→ ${method}`, params === undefined ? undefined : params);
  try {
    const r = await state.provider.request(payload);
    setIO(payload, r, '');
    log('ok', `← ${method} 成功`, r);
    return r;
  } catch (e) {
    setIO(payload, undefined, errMsg(e));
    log('err', `← ${method} 失败: ${errMsg(e)}`);
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { logged: true });
  }
}

async function refreshChain() {
  const r = await request('bts_chainId');
  if (state.chainId !== r.chainId) state.assetCache.clear();
  state.chainId = r.chainId; state.network = r.network;
  const n = NODES[r.chainId];
  $('#network').textContent = n ? `${n.label} (${r.network})` : r.network;
  $('#chain-id').textContent = r.chainId;
  $('#node-url').textContent = '-';
  const badge = $('#net-badge');
  if (badge) {
    const label = n ? n.label : (r.network || '未知网络');
    badge.textContent = '网络: ' + label;
    badge.className = 'net-badge ' + (r.network === 'mainnet' ? 'mainnet' : r.network === 'testnet' ? 'testnet' : 'unknown');
  }
  try { await node().connect(); } catch (e) { log('err', '查询节点连接失败: ' + errMsg(e)); }
}

function renderAccounts(list, followFirst) {
  state.accounts = Array.isArray(list) ? list : [];
  $('#accounts').textContent = state.accounts.length ? state.accounts.map((a) => `${a.name} (${a.id})`).join(', ') : '无(未连接或钱包已锁定)';
  const sel = $('#signer'); const prev = sel.value;
  sel.replaceChildren(...(state.accounts.length ? state.accounts : [{ id: '', name: '(请先连接)' }]).map((a) => {
    const o = document.createElement('option'); o.value = a.id; o.textContent = a.id ? `${a.name} (${a.id})` : a.name; return o;
  }));
  if (!followFirst && state.accounts.some((a) => a.id === prev)) sel.value = prev;
  const ta = $('#anyop-json');
  if (ta && sel.value && ta.value.includes('"$ACCOUNT"')) ta.value = ta.value.split('"$ACCOUNT"').join(JSON.stringify(sel.value));
}

function signer() {
  const id = $('#signer').value;
  if (!id) throw new Error('请先连接钱包并选择签名账户');
  return id;
}

async function submitOps(operations, method) {
  if (method !== 'bts_signTransaction' && method !== 'bts_signAndBroadcast') {
    throw new Error('请选择仅签名或签名并广播');
  }
  const r = await request(method, { operations });
  log('ok', r.broadcasted ? `已广播,txid ${r.txid}` : `已签名(未广播),txid ${r.txid}`);
  if (r.signed_transaction) log('', '签名结果: ' + JSON.stringify(r.signed_transaction));
  return r;
}

function guard(fn) {
  return async (ev) => {
    if (ev && ev.preventDefault) ev.preventDefault();
    const btn = ev && ev.submitter ? ev.submitter : ev && ev.currentTarget && ev.currentTarget.tagName === 'BUTTON' ? ev.currentTarget : null;
    if (btn) btn.disabled = true;
    try { await fn(ev); } catch (e) { if (!(e && e.logged)) log('err', '错误: ' + errMsg(e)); } finally { if (btn) btn.disabled = false; }
  };
}

// ---------------- 表单 ----------------
async function onTransfer(method) {
  const f = new FormData($('#form-transfer'));
  const from = signer();
  const to = await resolveAccount(f.get('to'));
  const asset = await resolveAsset(f.get('asset'));
  const amount = toInteger(f.get('amount'), asset.precision);
  log('', `解析: 收款 ${to.name} → ${to.id};${f.get('amount')} ${asset.symbol} (${asset.id}, 精度 ${asset.precision}) → ${amount}`);
  const op = { from, to: to.id, amount: { amount, asset_id: asset.id }, extensions: [] };
  const memo = String(f.get('memo') || '');
  if (memo) op.memo = memo; // plaintext: the wallet encrypts it with your memo key
  await submitOps([['transfer', op]], method);
}

async function onOrder(method) {
  const f = new FormData($('#form-order'));
  const seller = signer();
  const sa = await resolveAsset(f.get('sellAsset'));
  const ra = await resolveAsset(f.get('recvAsset'));
  if (sa.id === ra.id) throw new Error('卖出与收到资产不能相同');
  const days = Math.min(365, Math.max(1, parseInt(f.get('days'), 10) || 7));
  const expiration = new Date(Date.now() + days * 86400e3).toISOString().slice(0, 19);
  const op = {
    seller,
    amount_to_sell: { amount: toInteger(f.get('sellAmount'), sa.precision), asset_id: sa.id },
    min_to_receive: { amount: toInteger(f.get('recvAmount'), ra.precision), asset_id: ra.id },
    expiration, fill_or_kill: f.get('fok') === 'on', extensions: [],
  };
  await submitOps([['limit_order_create', op]], method);
}

async function onCancel(method) {
  const f = new FormData($('#form-cancel'));
  const order = String(f.get('order')).trim();
  if (!/^1\.7\.\d+$/.test(order)) throw new Error('挂单 ID 应为 1.7.x');
  await submitOps([['limit_order_cancel', { fee_paying_account: signer(), order, extensions: [] }]], method);
}

async function onLoadOrders() {
  const id = signer();
  const res = await node().call('get_full_accounts', [[id], false]);
  const orders = (res && res[0] && res[0][1] && res[0][1].limit_orders) || [];
  const ul = $('#orders'); ul.replaceChildren();
  if (!orders.length) { const li = document.createElement('li'); li.textContent = '该账户没有挂单'; ul.append(li); return; }
  for (const o of orders) {
    const base = await resolveAsset(o.sell_price.base.asset_id); const quote = await resolveAsset(o.sell_price.quote.asset_id);
    const li = document.createElement('li');
    li.textContent = `${o.id}  卖 ${fromInteger(o.for_sale, base.precision)} ${base.symbol} → ${quote.symbol}  (到期 ${o.expiration})`;
    li.addEventListener('click', () => { document.querySelector('#form-cancel [name=order]').value = o.id; });
    ul.append(li);
  }
  log('ok', `已加载 ${orders.length} 个挂单(点击可填入撤单)`);
}


async function onSwap(method) {
  const f = new FormData($('#form-swap'));
  const pool = String(f.get('pool') || '').trim();
  if (!/^1\.19\.\d+$/.test(pool)) throw new Error('流动池 ID 应为 1.19.x');
  const sa = await resolveAsset(f.get('sellAsset'));
  const ra = await resolveAsset(f.get('recvAsset'));
  if (sa.id === ra.id) throw new Error('卖出与收到资产不能相同');
  const op = {
    account: signer(),
    pool,
    amount_to_sell: { amount: toInteger(f.get('sellAmount'), sa.precision), asset_id: sa.id },
    min_to_receive: { amount: toInteger(f.get('recvAmount'), ra.precision), asset_id: ra.id },
    extensions: [],
  };
  await submitOps([['liquidity_pool_exchange', op]], method);
}

async function onProposal(method) {
  const f = new FormData($('#form-proposal'));
  const from = signer();
  const to = await resolveAccount(f.get('to'));
  const asset = await resolveAsset(f.get('asset'));
  const days = Math.min(30, Math.max(1, parseInt(f.get('days'), 10) || 7));
  const expiration_time = new Date(Date.now() + days * 86400e3).toISOString().slice(0, 19);
  const inner = {
    from, to: to.id,
    amount: { amount: toInteger(f.get('amount'), asset.precision), asset_id: asset.id },
    extensions: [],
  };
  const op = { fee_paying_account: from, expiration_time, proposed_ops: [['transfer', inner]], extensions: [] };
  await submitOps([['proposal_create', op]], method);
}

// ---------------- 任意操作 ----------------
const TEMPLATES = window.BTS_OP_TEMPLATES || [];
const RISK_CN = { normal: '普通', caution: '注意', high: '高风险' };

function fillTemplate() {
  const t = TEMPLATES.find((x) => x.name === $('#anyop-select').value);
  if (!t) return;
  let acct = '$ACCOUNT';
  try { acct = signer(); } catch { /* not connected yet */ }
  $('#anyop-json').value = JSON.stringify(t.template, null, 2).split('"$ACCOUNT"').join(JSON.stringify(acct));
}

function initAnyOp() {
  const sel = $('#anyop-select');
  for (const t of TEMPLATES) {
    const o = document.createElement('option');
    o.value = t.name;
    o.textContent = `#${t.id} ${t.name} — ${t.label}${t.virtual ? '(虚拟,钱包会拒绝)' : ''} [${RISK_CN[t.risk] || t.risk}]`;
    sel.append(o);
  }
  sel.addEventListener('change', fillTemplate);
  $('#anyop-reset').addEventListener('click', fillTemplate);
  $('#signer').addEventListener('change', fillTemplate);
  fillTemplate();
}

async function onAnyOp(method) {
  const name = $('#anyop-select').value;
  let parsed;
  try { parsed = JSON.parse($('#anyop-json').value); } catch (e) { throw new Error('JSON 格式错误: ' + e.message); }
  let acct = null;
  try { acct = signer(); } catch { /* ignore */ }
  const replace = (v) => Array.isArray(v) ? v.map(replace) : v && typeof v === 'object'
    ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, replace(x)])) : (v === '$ACCOUNT' ? (acct || (() => { throw new Error('请先连接并选择签名账户'); })()) : v);
  parsed = replace(parsed);
  const ops = Array.isArray(parsed) ? parsed : [[name, parsed]];
  await submitOps(ops, method);
}

// ---------------- 初始化 ----------------
function attach(provider) {
  if (state.provider) return;
  state.provider = provider;
  setProviderStatus(true);
  log('ok', `检测到钱包提供者 (isCubWallet=${!!provider.isCubWallet}, isBtsWallet=${!!provider.isBtsWallet})`);
  provider.on('lock', () => { log('event', '事件: lock(钱包已锁定)'); renderAccounts([]); });
  provider.on('unlock', () => { log('event', '事件: unlock(钱包已解锁)'); request('bts_accounts').then(renderAccounts).catch(() => {}); });
  // 钱包里切换当前账户(或在钱包里连接/断开本站账户)时触发。列表第一项就是钱包的当前账户,签名账户跟着切换。
  provider.on('accountsChanged', (list) => {
    log('event', '事件: accountsChanged', list);
    if (!state.accounts.length && !(list || []).length) return;
    renderAccounts(list, true);
  });
  provider.on('chainChanged', (d) => {
    log('event', '事件: chainChanged', d);
    renderAccounts([]); $('#orders').replaceChildren();
    refreshChain().then(() => request('bts_accounts')).then(renderAccounts).catch(() => {});
  });
  refreshChain().then(() => request('bts_accounts')).then(renderAccounts).catch(() => {});
}

document.addEventListener('DOMContentLoaded', () => {
  $('#btn-clear').addEventListener('click', () => {
    $('#log').replaceChildren();
    const evl = $('#event-log');
    if (evl) { evl.textContent = '等待事件…'; evl.dataset.empty = '1'; }
    setIO('(尚未调用)', '(尚未调用)', '(无)');
  });
  $('#btn-chain').addEventListener('click', guard(refreshChain));
  $('#btn-connect').addEventListener('click', guard(async () => renderAccounts(await request('bts_requestAccounts'))));
  $('#btn-disconnect').addEventListener('click', () => {
    renderAccounts([]);
    log('', '已在本页断开(未调用钱包;站点授权仍保留,可在钱包设置中撤销)');
  });
  $('#btn-accounts').addEventListener('click', guard(async () => renderAccounts(await request('bts_accounts'))));
  $('#btn-sign-message').addEventListener('click', guard(async () => {
    const message = $('#msg-text').value;
    const encoding = $('#msg-hex').checked ? 'hex' : 'utf8';
    const params = { message, encoding };
    if ($('#signer').value) params.account = signer();
    const r = await request('bts_signMessage', params);
    $('#msg-result').textContent = JSON.stringify(r, null, 2);
  }));
  $('#btn-orders').addEventListener('click', guard(onLoadOrders));
  const bindForm = (form, fn, signBtn, broadcastBtn) => {
    if (!form) return;
    form.addEventListener('submit', guard(async (ev) => { ev.preventDefault(); await fn('bts_signTransaction'); }));
    if (signBtn) signBtn.addEventListener('click', guard(async (ev) => { ev.preventDefault(); await fn('bts_signTransaction'); }));
    if (broadcastBtn) broadcastBtn.addEventListener('click', guard(async (ev) => { ev.preventDefault(); await fn('bts_signAndBroadcast'); }));
  };
  bindForm($('#form-transfer'), onTransfer, null, $('[data-testid=tf-broadcast]'));
  bindForm($('#form-order'), onOrder, null, $('[data-testid=order-broadcast]'));
  bindForm($('#form-cancel'), onCancel, null, $('[data-testid=cancel-broadcast]'));
  bindForm($('#form-swap'), onSwap, null, $('[data-testid=swap-broadcast]'));
  bindForm($('#form-proposal'), onProposal, null, $('[data-testid=prop-broadcast]'));
  $('#anyop-submit').addEventListener('click', guard(() => onAnyOp('bts_signTransaction')));
  $('#anyop-broadcast').addEventListener('click', guard(() => onAnyOp('bts_signAndBroadcast')));
  initAnyOp();

  if (window.bitshares) attach(window.bitshares);
  else {
    setProviderStatus(false);
    window.addEventListener('bitshares#initialized', () => window.bitshares && attach(window.bitshares), { once: true });
    if (location.protocol === 'file:') log('err', '请不要用 file:// 打开:钱包只向 https 或 http://localhost / 127.0.0.1 注入提供者。');
  }
});
