import { describe, expect, it } from 'vitest';
import { publicKeyFromPrivate, publicKeyToString, randomPrivateKey } from '../src/lib/keys';
import { serializeTransaction, type Transaction } from '../src/lib/ops';
import { MAINNET_CHAIN_ID, txidOf } from '../apps/safe/src/lib/safe-tx';
import { signTransactionBytes } from '../src/lib/tx';
import { ALLOWED_ORIGIN, MAX_BODY_BYTES, RATE_LIMIT_PER_MINUTE, handleSafeQueue } from '../workers/safe-queue/src/handler';
import { MemoryKv } from '../workers/safe-queue/src/store';

function soonExpiration(hours = 12): string {
  return new Date(Date.now() + hours * 3600 * 1000).toISOString().slice(0, 19);
}

function sampleTx(expiration = soonExpiration()): Transaction {
  return {
    ref_block_num: 100,
    ref_block_prefix: 200,
    expiration,
    operations: [[0, {
      fee: { amount: '2715', asset_id: '1.3.0' },
      from: '1.2.50',
      to: '1.2.17',
      amount: { amount: '100000', asset_id: '1.3.0' },
      extensions: [],
    }]],
    extensions: [],
  };
}

function sign(tx: Transaction, priv = randomPrivateKey()): { sig: string; pub: string } {
  const [sig] = signTransactionBytes(MAINNET_CHAIN_ID, serializeTransaction(tx), [priv]);
  return { sig: sig!, pub: publicKeyToString(publicKeyFromPrivate(priv)) };
}

async function call(kv: MemoryKv, path: string, init: RequestInit & { ip?: string; nowMs?: number } = {}) {
  const { ip, nowMs, ...rest } = init;
  const request = new Request(`https://queue.example${path}`, {
    ...rest,
    headers: { origin: ALLOWED_ORIGIN, 'content-type': 'application/json', ...(rest.headers ?? {}) },
  });
  return handleSafeQueue(request, { SAFE_QUEUE: kv }, { clientIp: ip ?? '1.1.1.1', nowMs });
}

describe('队列后端', () => {
  it('OPTIONS 预检返回无响应体的 204，并带上允许来源的 CORS 头', async () => {
    const kv = new MemoryKv();
    // Node 的 Response 与 Cloudflare Workers 一样：204 不能带响应体。
    expect(() => new Response('{}', { status: 204 })).toThrow(TypeError);

    const res = await handleSafeQueue(new Request('https://queue.example/v1/transactions', {
      method: 'OPTIONS',
      headers: {
        origin: ALLOWED_ORIGIN,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    }), { SAFE_QUEUE: kv }, { clientIp: '9.9.9.9' });

    expect(res.status).toBe(204);
    expect(res.body).toBeNull();
    expect(await res.text()).toBe('');
    expect(res.headers.get('access-control-allow-origin')).toBe(ALLOWED_ORIGIN);
    expect(res.headers.get('access-control-allow-methods')).toBe('GET,POST,OPTIONS');
    expect(res.headers.get('access-control-allow-headers')).toBe('content-type');
    expect(res.headers.get('vary')).toBe('Origin');

    const local = await handleSafeQueue(new Request('https://queue.example/v1/transactions', {
      method: 'OPTIONS',
      headers: { origin: 'http://localhost:5173', 'access-control-request-method': 'POST' },
    }), { SAFE_QUEUE: kv }, { clientIp: '9.9.9.7' });
    expect(local.status).toBe(204);
    expect(local.body).toBeNull();
    expect(await local.text()).toBe('');
    expect(local.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(local.headers.get('access-control-allow-methods')).toBe('GET,POST,OPTIONS');
    expect(local.headers.get('access-control-allow-headers')).toBe('content-type');
    expect(local.headers.get('vary')).toBe('Origin');
  });

  it('允许官网来源并拒绝未知来源的预检以外请求仍返回 CORS 头仅给允许来源', async () => {
    const kv = new MemoryKv();
    const ok = await handleSafeQueue(new Request('https://queue.example/health', { headers: { origin: ALLOWED_ORIGIN } }), { SAFE_QUEUE: kv }, { clientIp: '9.9.9.9' });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe(ALLOWED_ORIGIN);
    const denied = await handleSafeQueue(new Request('https://queue.example/health', { headers: { origin: 'https://evil.example' } }), { SAFE_QUEUE: kv }, { clientIp: '9.9.9.8' });
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('拒绝结构无效的交易和无效签名', async () => {
    const kv = new MemoryKv();
    const bad = await call(kv, '/v1/transactions', { method: 'POST', body: JSON.stringify({ account: '1.2.50', transaction: { expiration: 'x' } }) });
    expect(bad.status).toBe(400);
    const tx = sampleTx();
    const invalid = await call(kv, '/v1/transactions', {
      method: 'POST',
      body: JSON.stringify({ account: '1.2.50', transaction: { ...tx, signatures: ['11'.repeat(65)] } }),
    });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: expect.stringMatching(/签名/) });
  });

  it('合并签名时去重，并且不能改写交易字段', async () => {
    const kv = new MemoryKv();
    const tx = sampleTx();
    const a = sign(tx);
    const b = sign(tx);
    const created = await call(kv, '/v1/transactions', {
      method: 'POST',
      body: JSON.stringify({ account: '1.2.50', transaction: { ...tx, signatures: [a.sig] } }),
    });
    expect(created.status).toBe(201);
    const id = txidOf(tx);
    const merged = await call(kv, `/v1/transactions/${id}/signatures`, {
      method: 'POST',
      body: JSON.stringify({ signatures: [a.sig, b.sig] }),
    });
    expect(merged.status).toBe(200);
    const body = await merged.json() as { transaction: Transaction & { signatures: string[] } };
    expect(body.transaction.signatures).toEqual([a.sig, b.sig]);
    expect(body.transaction.ref_block_num).toBe(tx.ref_block_num);
    expect(body.transaction.expiration).toBe(tx.expiration);
    expect(body.transaction.operations).toEqual(tx.operations);

    const rewritten = await call(kv, `/v1/transactions/${id}/signatures`, {
      method: 'POST',
      body: JSON.stringify({ signatures: [b.sig], transaction: { ...tx, expiration: '2099-01-02T00:00:00', signatures: [b.sig] } }),
    });
    expect(rewritten.status).toBe(409);
  });

  it('过期记录会被过滤，请求过大或过于频繁会被拒绝', async () => {
    const kv = new MemoryKv();
    const expired = sampleTx('2020-01-01T00:00:00');
    const put = await call(kv, '/v1/transactions', {
      method: 'POST',
      body: JSON.stringify({ account: '1.2.50', transaction: expired }),
      nowMs: Date.parse('2020-01-02T00:00:00Z'),
    });
    expect(put.status).toBe(400);

    const tooFar = await call(kv, '/v1/transactions', {
      method: 'POST',
      body: JSON.stringify({ account: '1.2.50', transaction: sampleTx('2099-01-01T00:00:00') }),
    });
    expect(tooFar.status).toBe(400);

    const live = sampleTx();
    await call(kv, '/v1/transactions', { method: 'POST', body: JSON.stringify({ account: '1.2.50', transaction: live }) });
    const listed = await call(kv, '/v1/accounts/1.2.50/transactions', { nowMs: Date.now() + 2 * 86400 * 1000 });
    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({ transactions: [] });

    const huge = await call(kv, '/v1/transactions', {
      method: 'POST',
      headers: { 'content-length': String(MAX_BODY_BYTES + 1) },
      body: JSON.stringify({ account: '1.2.50', transaction: live }),
    });
    expect(huge.status).toBe(413);

    const kv2 = new MemoryKv();
    let last = 0;
    for (let i = 0; i < RATE_LIMIT_PER_MINUTE + 1; i++) {
      const res = await call(kv2, '/health', { ip: '8.8.8.8' });
      last = res.status;
    }
    expect(last).toBe(429);
  });

  it('列出账户队列时会继续读取 KV 的后续分页', async () => {
    const kv = new MemoryKv(1);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const tx = sampleTx();
      tx.ref_block_num = 100 + i;
      tx.operations = [[0, {
        fee: { amount: '2715', asset_id: '1.3.0' },
        from: '1.2.50',
        to: '1.2.17',
        amount: { amount: String(100000 + i), asset_id: '1.3.0' },
        extensions: [],
      }]];
      const created = await call(kv, '/v1/transactions', {
        method: 'POST',
        body: JSON.stringify({ account: '1.2.50', transaction: tx }),
        ip: `2.2.2.${i}`,
      });
      expect(created.status).toBe(201);
      ids.push(txidOf(tx));
    }
    const listed = await call(kv, '/v1/accounts/1.2.50/transactions', { ip: '3.3.3.3' });
    expect(listed.status).toBe(200);
    const body = await listed.json() as { transactions: { id: string }[] };
    expect(body.transactions.map((row) => row.id).sort()).toEqual([...ids].sort());
  });
});
