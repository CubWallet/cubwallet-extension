import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseMemoRequest } from '../src/lib/memo-request';

const permitted = [{ id: '1.2.5', name: 'alice' }];

describe('bts_memoCrypt 参数', () => {
  it('未连接时拒绝', () => {
    expect(() => parseMemoRequest({ action: 'encrypt', peer: '1.2.6', purpose: '订单', text: 'hi' }, [])).toThrow(/bts_requestAccounts/);
  });

  it('加密要求对方账户和用途', () => {
    const req = parseMemoRequest({ action: 'encrypt', peer: '1.2.6', purpose: '订单 abc 收款信息', text: '支付宝' }, permitted);
    expect(req.accountId).toBe('1.2.5');
    expect(req.text).toBe('支付宝');
    expect(() => parseMemoRequest({ action: 'sealChatKey', peer: 'BTS123', purpose: '订单' }, permitted)).toThrow(/1\.2\.x/);
  });

  it('解密要求备注公钥和密文', () => {
    const peer = 'BTS' + '1'.repeat(50);
    expect(() => parseMemoRequest({ action: 'openChatKey', peer, purpose: '订单', nonce: '12', cipher: 'AAAA' }, permitted)).not.toThrow();
    expect(() => parseMemoRequest({ action: 'decrypt', peer: '1.2.6', purpose: '订单', nonce: '12', cipher: 'AAAA' }, permitted)).toThrow(/备注公钥/);
  });

  it('后台登记了这个方法，确认页能显示用途', () => {
    const bg = readFileSync(new URL('../src/background/index.ts', import.meta.url), 'utf8');
    const ui = readFileSync(new URL('../src/ui/approval.tsx', import.meta.url), 'utf8');
    expect(bg).toContain("case 'bts_memoCrypt'");
    expect(bg).toContain('wipe(priv)');
    expect(ui).toContain('备注私钥不会离开钱包');
    expect(ui).toContain('memo-purpose');
  });
});
