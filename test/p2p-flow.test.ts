import { describe, expect, it } from 'vitest';
import { adDraft, adStorageOp, approveProposal, bondRefundProposal, cancelProposal, escrowAuthorityIssue, escrowInOps, parseEscrowPool, platformStillControls, prepareOrder, proposalDeadline, proposalKind, releaseProposal, settleOfferOp, PROPOSAL_LIFE_SECS, PROPOSAL_MAX_SECS } from '../apps/p2p/src/lib/flow';
import { fiatWords, userOrderStatus } from '../apps/p2p/src/lib/labels';
import { deadlineBlock, earliestPartyKey, openChatKey, openText, sealChatKey, sealText } from '../apps/p2p/src/lib/payinfo';
import { ASSIGN_STEPS, assignEscrowTx, compensatedSettle, depositSlashOp, escrowCreateOp, escrowDeskCanSign, paramsForPublish, paramsPublishOp, poolRemoveOp, poolWriteOp, rulingLines, rulingProposal, rulingSplit } from '../apps/p2p/src/lib/later';
import { decodeCustomData } from '../apps/p2p/src/lib/storage';
import { authorityIssue } from '../apps/p2p/src/pages/OrderTools';
import { encodeEventData } from '../apps/p2p/src/lib/storage';
import { publicKeyFromPrivate, publicKeyToString, randomPrivateKey } from '../src/lib/keys';
import { analyze, type OrderView } from '../apps/p2p/src/lib/machine';
import { archiveLedger, archiveSignShort, blockedEscrows, counterpartiesOf, esReadDecision, escrowsOf, historyPageComplete, historyStartBefore, nodeDeskOrders, nodeHistoryList, ordersForDesk, ordersFromSnapshot, pickEscrow, readPagedHistory, refundsForEscrow, refundsForHeld, snapshotOrderRead } from '../apps/p2p/src/lib/orders';
import { p2pConfig, resolveConfig } from '../apps/p2p/src/lib/config';
import { globalSignerOk } from '../apps/p2p/src/lib/events';
import { parseHash } from '../apps/p2p/src/lib/router';
import { decodeRecord, encodeRecord, limitsFromParams } from '../apps/p2p/src/lib/protocol';
import { feeFromGlobal } from '../apps/p2p/src/lib/orders';
import { compensationFromTransfers, endingCanApprove, endingReserveShort, escrowControl, extraRefunds, handoffOf, orderFoundation, proposalAgrees, proposalCheck, reserveShort, rulingFromTransfers, transfersOf, updatesOf } from '../apps/p2p/src/lib/flow';
import { ARBITER, BACKUP, BOND, ESCROW, FOUNDATION, MERCHANT, PLATFORM, REGISTRAR, TRX, USD_AMOUNT, USER, ctx, custom, resetSeq, sampleAd, sampleOrder, transfer } from './p2p-fixture';

const base = {
  ad: sampleAd(),
  adRef: `${MERCHANT}/a1`,
  user: USER,
  escrow: ESCROW,
  escrowControlled: true,
  arbiter: ARBITER,
  usdAmount: '1000000',
  payMethod: 'alipay' as const,
  whitelistOk: true,
  merchantAvailable: 50_000_000n,
  now: 1_000,
  limits: limitsFromParams(null),
  arbiterList: [] as string[],
  rulesHash: null,
};

describe('下单和放币操作', () => {
  it('下单交易同时转入用户保证金并写入下单事件', () => {
    const prepared = prepareOrder(base);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.preview.fiatAmount).toBe('720.00');
    expect(prepared.preview.bond).toBe('50000000');
    expect(prepared.preview.operations).toHaveLength(2);
    expect(prepared.preview.operations[0]).toEqual(['transfer', { from: USER, to: ESCROW, amount: { amount: '50000000', asset_id: '1.3.0' }, extensions: [] }]);
    expect(prepared.preview.operations[1]?.[0]).toBe('custom');
    expect(String((prepared.preview.operations[1]?.[1] as { data: string }).data)).toMatch(/^[0-9a-f]+$/);
  });

  it('余额不足、托管账户不由登记账户控制、超额时拒绝构造', () => {
    expect(prepareOrder({ ...base, merchantAvailable: 0n }).ok).toBe(false);
    const uncontrolled = prepareOrder({ ...base, escrowControlled: false });
    expect(uncontrolled.ok).toBe(false);
    if (!uncontrolled.ok) expect(uncontrolled.issues).toContain('escrow_control');
    expect(prepareOrder({ ...base, usdAmount: '1' }).ok).toBe(false);
  });

  it('放币提案退回双方保证金，批准只添加主动权限', () => {
    const proposal = releaseProposal(MERCHANT, ESCROW, USER, USER, MERCHANT, '1000000', '50000000', 2_000);
    const ops = (proposal[1] as { proposed_ops: unknown[] }).proposed_ops;
    expect(ops).toHaveLength(3);
    expect(approveProposal(USER, '1.10.9')[1]).toMatchObject({ proposal: '1.10.9', active_approvals_to_add: [USER] });
    expect(escrowInOps(MERCHANT, ESCROW, '1000000', '50000000').map((op) => op[0])).toEqual(['transfer', 'transfer']);
  });

  it('托管目录和仍由登记账户控制的权限', () => {
    expect(parseEscrowPool({ accounts: [ESCROW, 'nope'] })).toEqual([ESCROW]);
    expect(parseEscrowPool(JSON.stringify([ESCROW]))).toEqual([ESCROW]);
    expect(parseEscrowPool(null, ESCROW)).toEqual([ESCROW]);
    const auth = { weight_threshold: 1, account_auths: [[MERCHANT, 1]] as [string, number][], key_auths: [] };
    expect(platformStillControls(auth, MERCHANT)).toBe(true);
    expect(platformStillControls({ ...auth, key_auths: ['BTS'] }, MERCHANT)).toBe(false);
    expect(adStorageOp(MERCHANT, 'a1', null)[0]).toBe('custom');
    expect(parseHash('#/order/abc')).toEqual({ page: 'order', id: 'abc' });
    expect(parseHash('#/merchant')).toEqual({ page: 'merchant' });
  });

  it('快照里的下单事件不在商家历史中也能还原，并查出托管账户转账', async () => {
    const order = sampleOrder();
    const op = custom(1_000, USER, order, { trxId: TRX, opInTrx: 1 });
    expect(escrowsOf([op])).toEqual([ESCROW]);
    expect(counterpartiesOf([op])).toEqual(expect.arrayContaining([MERCHANT]));
    let asked = '';
    const rows = await ordersFromSnapshot({ customOps: [op] }, ctx(sampleAd(), 2_000), p2pConfig, async (url) => {
      asked = String(url);
      return new Response(JSON.stringify({ hits: { hits: [] } }), { status: 200 });
    });
    expect(asked).toContain('bitshares-');
    expect(asked.includes('bitshares-*')).toBe(false);
    expect(rows.map((item) => item.id)).toContain(TRX);
    expect(rows[0]?.parties.merchant).toBe(MERCHANT);
  });

  it('修改广告时按链上数量填回，卖币方看到应收', () => {
    const draft = adDraft(sampleAd());
    expect(draft.min).toBe('10');
    expect(draft.max).toBe('5000');
    expect(draft.total).toBe('50000');
    expect(draft.pays).toEqual(['alipay', 'bank']);
    expect(fiatWords(USER, USER, MERCHANT)[0]).toBe('应付 CNY');
    expect(fiatWords(MERCHANT, USER, MERCHANT)[0]).toBe('应收 CNY');
  });

  it('提案 7 天到期，能认出放币、取消和退回保证金', () => {
    const order = funded();
    const now = 1_700_000_000;
    const cancel = cancelProposal(USER, order, now);
    const exp = (cancel[1] as { expiration_time: string }).expiration_time;
    expect(proposalDeadline(now) - now).toBe(PROPOSAL_LIFE_SECS);
    expect(PROPOSAL_LIFE_SECS).toBeLessThanOrEqual(PROPOSAL_MAX_SECS);
    expect(exp.endsWith('Z')).toBe(false);
    expect(bondRefundProposal(USER, ESCROW, BOND, now)[0]).toBe('proposal_create');
    expect(proposalKind([
      { from: ESCROW, to: USER, amount: USD_AMOUNT, asset: '1.3.121' },
      { from: ESCROW, to: USER, amount: BOND, asset: '1.3.0' },
      { from: ESCROW, to: MERCHANT, amount: BOND, asset: '1.3.0' },
    ], order)).toBe('release');
    expect(proposalKind([{ from: ESCROW, to: USER, amount: BOND, asset: '1.3.0' }], order)).toBe('bond_refund');
    expect(proposalKind([
      { from: ESCROW, to: MERCHANT, amount: USD_AMOUNT, asset: '1.3.121' },
      { from: ESCROW, to: USER, amount: BOND, asset: '1.3.0' },
      { from: ESCROW, to: MERCHANT, amount: BOND, asset: '1.3.0' },
    ], order)).toBe('cancel');
    const offer = settleOfferOp(USER, order, '1.10.9', now);
    expect(offer[0]).toBe('custom');
  });

  it('接受前要求托管账户已是最终权限', () => {
    const expectAuth = { buyer: USER, seller: MERCHANT, arbiter: ARBITER, backup: BACKUP, registrar: REGISTRAR };
    const ready = { weight_threshold: 3, account_auths: [[USER, 2], [MERCHANT, 2], [ARBITER, 1], [BACKUP, 1]] as [string, number][], key_auths: [] };
    expect(escrowAuthorityIssue(ready, expectAuth)).toBeNull();
    expect(escrowAuthorityIssue({ ...ready, account_auths: [[USER, 2], [MERCHANT, 2], [ARBITER, 1], [REGISTRAR, 1]] }, expectAuth)).toBe('registrar');
    expect(escrowAuthorityIssue({ ...ready, weight_threshold: 1 }, expectAuth)).toBe('threshold');
    const order = { parties: { coinBuyer: USER, coinSeller: MERCHANT }, order: sampleOrder() } as OrderView;
    expect(authorityIssue(order, ready, ready, REGISTRAR)).toBeNull();
    expect(authorityIssue(order, { ...ready, account_auths: [[USER, 2], [MERCHANT, 2], [ARBITER, 1], [REGISTRAR, 1]] }, ready, REGISTRAR)).toBe('registrar');
  });

  it('收款信息用备注公钥封聊天密钥，再封正文', async () => {
    const seller = randomPrivateKey();
    const buyer = randomPrivateKey();
    const sealed = await sealChatKey(seller, publicKeyToString(publicKeyFromPrivate(buyer)));
    const key = await openChatKey(buyer, sealed.from_key, sealed.nonce, sealed.cipher);
    const msg = await sealText(key, 'alipay-13800001111');
    expect(await openText(key, msg.nonce, msg.cipher)).toBe('alipay-13800001111');
    await expect(openText(key, msg.nonce, flipCipherByte(msg.cipher))).rejects.toThrow();
  });

  it('双方选用更早的同一把聊天密钥，付款截止区块按 3 秒计算', () => {
    const later = { time: 20, payer: USER, to: MERCHANT, from_key: 'BTS1', to_key: 'BTS2', nonce: '2', cipher: 'bb' };
    const earlier = { time: 10, payer: MERCHANT, to: USER, from_key: 'BTS2', to_key: 'BTS1', nonce: '1', cipher: 'aa' };
    expect(earliestPartyKey([later, earlier], USER, MERCHANT)?.payer).toBe(MERCHANT);
    expect(deadlineBlock(1_000_000, 3_000_000, 3_000_030)).toBe(1_000_010);
    expect(deadlineBlock(1_000_000, 3_000_000, 2_999_970)).toBe(999_990);
    expect(() => depositSlashOp(PLATFORM, MERCHANT, '1.2.9', '1', PLATFORM, 'x', '0'.repeat(40), 1)).toThrow(/40/);
  });

  it('陈述正文只在密文里，公开字段是空的', () => {
    const secret = '只有仲裁人该看到这句话';
    const key = `BTS${'A'.repeat(50)}`;
    const encoded = encodeEventData({
      p: 'cwp2p', v: 1, t: 'statement', o: TRX, to: ARBITER, role: 'buyer', proof: '', refs: [],
      from_key: key, to_key: key, nonce: '11', cipher: 'QWxpcGF5', ts: 10,
    });
    const text = new TextDecoder().decode(Uint8Array.from(encoded.match(/../g) ?? [], (hex) => Number.parseInt(hex, 16)));
    expect(text).toContain('"proof":""');
    expect(text.includes(secret)).toBe(false);
  });

  it('创建托管账户后只由登记账户持有', () => {
    const op = escrowCreateOp(REGISTRAR, 'cwp2p-esc-0001', `BTS${'A'.repeat(50)}`);
    const body = op[1] as { registrar: string; referrer: string; referrer_percent: number; name: string; owner: { account_auths: [string, number][] }; active: { account_auths: [string, number][] } };
    expect(op[0]).toBe('account_create');
    expect(body.registrar).toBe(REGISTRAR);
    expect(body.referrer).toBe(REGISTRAR);
    expect(body.referrer_percent).toBe(0);
    expect(body.name).toBe('cwp2p-esc-0001');
    expect(body.owner.account_auths).toEqual([[REGISTRAR, 1]]);
    expect(body.active.account_auths).toEqual([[REGISTRAR, 1]]);
    expect(body.owner.account_auths.flat()).not.toContain(PLATFORM);
  });

  it('挑选托管账户只看登记账户名下的目录', async () => {
    const controlled = { weight_threshold: 1, account_auths: [[REGISTRAR, 1]], key_auths: [], address_auths: [] };
    const other = { weight_threshold: 1, account_auths: [[PLATFORM, 1]], key_auths: [], address_auths: [] };
    const fetchFn = async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { params?: [string, string, unknown[]] };
      const method = body.params?.[1];
      const params = body.params?.[2] ?? [];
      if (method === 'get_storage_info') {
        expect(params[0]).toBe(REGISTRAR);
        expect(params[1]).toBe('cwp2p.pool.v1');
        return Response.json({ result: [{ key: 'pool', value: { accounts: ['1.2.401', ESCROW] } }] });
      }
      if (method === 'get_full_accounts') {
        const ids = params[0] as string[];
        return Response.json({ result: ids.map((id) => [id, { account: { name: id, owner: id === ESCROW ? controlled : other, active: id === ESCROW ? controlled : other }, balances: [] }]) });
      }
      return Response.json({ result: null });
    };
    expect(await pickEscrow(null, 'https://node.example', [], fetchFn)).toBeNull();
    expect(await pickEscrow(REGISTRAR, 'https://node.example', [], fetchFn)).toEqual({ id: ESCROW, controlled: true });
  });

  it('托管池按账户号逐条写入，非法账户号会被拒绝', () => {
    const op = poolWriteOp(REGISTRAR, [ESCROW, ESCROW, '1.2.401', ' 1.2.401 ']);
    const body = op[1] as { payer: string; required_auths: string[]; id: number; data: string };
    expect(op[0]).toBe('custom');
    expect(body.payer).toBe(REGISTRAR);
    expect(body.required_auths).toEqual([REGISTRAR]);
    expect(body.id).toBe(0);
    const decoded = decodeCustomData(body.data);
    expect(decoded.kind).toBe('storage');
    if (decoded.kind !== 'storage') return;
    expect(decoded.map.remove).toBe(false);
    expect(decoded.map.catalog).toBe('cwp2p.pool.v1');
    expect(decoded.map.entries).toHaveLength(2);
    for (const entry of decoded.map.entries) {
      expect(entry.value).toBe(JSON.stringify(entry.key));
      expect(parseEscrowPool(entry.value, entry.key)).toEqual([entry.key]);
    }
    const remove = poolRemoveOp(REGISTRAR, [ESCROW, ESCROW]);
    const removed = decodeCustomData((remove[1] as { data: string }).data);
    expect(removed.kind).toBe('storage');
    if (removed.kind !== 'storage') return;
    expect(removed.map.remove).toBe(true);
    expect(removed.map.catalog).toBe('cwp2p.pool.v1');
    expect(removed.map.entries).toEqual([{ key: ESCROW, value: null }]);
    expect((remove[1] as { payer: string; required_auths: string[] }).payer).toBe(REGISTRAR);
    expect((remove[1] as { required_auths: string[] }).required_auths).toEqual([REGISTRAR]);
    expect(() => poolWriteOp(REGISTRAR, ['not-an-id'])).toThrow(/账户号无效/);
    expect(() => poolWriteOp(REGISTRAR, [])).toThrow(/至少填写一个/);
    expect(() => poolRemoveOp('bad', [ESCROW])).toThrow(/登记账户无效/);
    expect(escrowDeskCanSign(REGISTRAR, REGISTRAR)).toBe(true);
    expect(escrowDeskCanSign(PLATFORM, REGISTRAR)).toBe(false);
    expect(escrowDeskCanSign(null, REGISTRAR)).toBe(false);
    expect(escrowDeskCanSign(REGISTRAR, null)).toBe(false);
  });

  it('分配交易先转入储备，再更新权限，再移出托管池', () => {
    const ops = assignEscrowTx({ registrar: REGISTRAR, escrow: ESCROW, buyer: USER, seller: MERCHANT, arbiter: ARBITER, backup: BACKUP, accountUpdateFee: '200000', reserve: '350000' });
    expect(ops.map((op) => op[0])).toEqual([...ASSIGN_STEPS]);
    expect((ops[0]?.[1] as { amount: { amount: string } }).amount.amount).toBe('550000');
    expect((ops[1]?.[1] as { account: string }).account).toBe(ESCROW);
    expect((ops[2]?.[1] as { payer: string }).payer).toBe(REGISTRAR);
    const release = releaseProposal(MERCHANT, ESCROW, USER, USER, MERCHANT, '1000000', '50000000', 2_000);
    const bonds = ((release[1] as { proposed_ops: { 1: { amount: { amount: string } } }[] }).proposed_ops).slice(1).map((op) => op[1].amount.amount);
    expect(bonds).toEqual(['50000000', '50000000']);
  });

  it('裁决可以选择交易币去向，保证金仍给胜诉方，仲裁人用实际签名人', () => {
    const order = funded();
    const buyer = rulingProposal(BACKUP, order, 'buyer', FOUNDATION, 2_000, 'buyer');
    const usd = ((buyer[1] as { proposed_ops: [string, { to: string; amount: { asset_id: string } }][] }).proposed_ops)[0]?.[1];
    expect(usd?.to).toBe(USER);
    expect(usd?.amount.asset_id).toBe('1.3.121');
    const seller = rulingProposal(ARBITER, order, 'seller', FOUNDATION, 2_000, 'seller');
    expect(((seller[1] as { proposed_ops: [string, { to: string }][] }).proposed_ops)[0]?.[1].to).toBe(MERCHANT);
    expect(rulingLines(order, 'buyer', FOUNDATION, BACKUP, 'buyer')[0]).toContain(USER);
    expect(rulingLines(order, 'buyer', FOUNDATION, BACKUP, 'buyer')[3]).toContain(BACKUP);
    const split = rulingSplit(BACKUP, order, 'buyer', '1.10.9', 2_000, 'buyer');
    const decoded = decodeRecord(JSON.parse(new TextDecoder().decode(Uint8Array.from(((split[1] as { data: string }).data).match(/../g) ?? [], (hex) => Number.parseInt(hex, 16)))));
    expect(decoded.ok && decoded.record.t === 'ruling_split' && decoded.record.usd_to).toBe('buyer');
    const old = decodeRecord({ p: 'cwp2p', v: 1, t: 'ruling_split', o: TRX, proposal: '1.10.9', winner: 'seller', loser: 'buyer', split: [
      { to: 'seller', amount: BOND, asset: '1.3.0', kind: 'bond_return' },
      { to: 'seller', amount: '25000000', asset: '1.3.0', kind: 'loser_to_winner' },
      { to: 'arbiter', amount: '5000000', asset: '1.3.0', kind: 'loser_to_arbiter' },
      { to: 'foundation', amount: '20000000', asset: '1.3.0', kind: 'loser_to_foundation' },
    ], ts: 1 });
    expect(old.ok && old.record.t === 'ruling_split' && old.record.usd_to).toBe('seller');
    const odd = [{ from: ESCROW, to: MERCHANT, amount: USD_AMOUNT, asset: '1.3.121' }, { from: ESCROW, to: ARBITER, amount: '5000000', asset: '1.3.0' }];
    expect(proposalKind(odd, order)).toBeNull();
    expect(reserveShort('1', '350000')).toBe(true);
    expect(reserveShort('350000', '350000')).toBe(false);
    expect(extraRefunds({ ...order, credits: [{ from: '1.2.777', asset: '1.3.121', amount: '5' }] }, REGISTRAR)).toEqual([{ to: '1.2.777', amount: '5', asset: '1.3.121' }]);
    expect(proposalAgrees(order, 'bond_refund', [{ from: ESCROW, to: USER, amount: BOND, asset: '1.3.0' }])).toBe(true);
    expect(feeFromGlobal({ parameters: { current_fees: { scale: 10000, parameters: [[6, { fee: 200000 }]] } } }, 6)).toBe('200000');
    const params = paramsPublishOp(PLATFORM, { ...limitsFromParams(null), p: 'cwp2p', v: 1, t: 'params', accept_secs: 900, transfer_secs: 900, pay_secs: 1800, release_secs: 1800, settle_secs: 7200, statement_secs: 43200, arb_secs: 86400, bond: '50000000', bond_asset: '1.3.0', display_deposit: '1000000000', display_deposit_asset: '1.3.0', display_refund_secs: 2419200, max_order: '50000000', max_order_asset: '1.3.121', fiat: 'CNY', asset: '1.3.121', pay: ['alipay'], ts: 1, registrar: REGISTRAR, escrow_reserve: '350000' });
    expect((params[1] as { payer: string }).payer).toBe(PLATFORM);
    const again = decodeRecord(encodeRecord(decodeRecord({ p: 'cwp2p', v: 1, t: 'params', accept_secs: 900, transfer_secs: 900, pay_secs: 1800, release_secs: 1800, settle_secs: 7200, statement_secs: 43200, arb_secs: 86400, bond: '50000000', bond_asset: '1.3.0', display_deposit: '1000000000', display_deposit_asset: '1.3.0', display_refund_secs: 2419200, max_order: '50000000', max_order_asset: '1.3.121', fiat: 'CNY', asset: '1.3.121', pay: ['alipay'], ts: 1, escrow_reserve: '350000' }).ok ? (decodeRecord({ p: 'cwp2p', v: 1, t: 'params', accept_secs: 900, transfer_secs: 900, pay_secs: 1800, release_secs: 1800, settle_secs: 7200, statement_secs: 43200, arb_secs: 86400, bond: '50000000', bond_asset: '1.3.0', display_deposit: '1000000000', display_deposit_asset: '1.3.0', display_refund_secs: 2419200, max_order: '50000000', max_order_asset: '1.3.121', fiat: 'CNY', asset: '1.3.121', pay: ['alipay'], ts: 1, escrow_reserve: '350000' }) as { ok: true; record: never }).record : {} as never));
    expect(again.ok && again.record.t === 'params' && again.record.escrow_reserve).toBe('350000');
    expect(limitsFromParams(null).escrowReserve).toBe('350000');
    expect(blockedEscrows([funded()], 1_700_000_000).has(ESCROW)).toBe(true);
  });

  it('分配前后的用户提示、净额退回、补偿结算和裁决提案', () => {
    const held = { weight_threshold: 1, account_auths: [[REGISTRAR, 1]] as [string, number][] };
    const ready = { weight_threshold: 3, account_auths: [[USER, 2], [MERCHANT, 2], [ARBITER, 1], [BACKUP, 1]] as [string, number][] };
    const waiting = { ...funded(), state: 'ordered' as const };
    expect(userOrderStatus(waiting, USER, { owner: held, active: held, registrar: REGISTRAR })?.[0]).toBe('等待分配托管账户');
    expect(userOrderStatus(waiting, USER, { owner: ready, active: ready, registrar: REGISTRAR })).toBeNull();
    const expired = { ...waiting, state: 'expired' as const, userBond: BOND, userBondOut: '0' };
    expect(userOrderStatus(expired, USER, { owner: held, active: held, registrar: REGISTRAR })?.[0]).toContain('未分配');
    expect(userOrderStatus(expired, USER, { owner: ready, active: ready, registrar: REGISTRAR })?.[0]).toContain('订单页');
    const net = { ...funded(), credits: [{ from: REGISTRAR, asset: '1.3.0', amount: '350000' }, { from: '1.2.777', asset: '1.3.121', amount: '9' }], payouts: [{ to: '1.2.777', asset: '1.3.121', amount: '4' }] };
    expect(extraRefunds(net, REGISTRAR)).toEqual([{ to: '1.2.777', amount: '5', asset: '1.3.121' }]);
    expect(extraRefunds(net, null).some((row) => row.to === REGISTRAR)).toBe(true);
    const order = funded();
    const compensated = transfersOf((compensatedSettle(USER, order, 'buyer', '1000000', 2_000)[1] as { proposed_ops: unknown[] }).proposed_ops);
    expect(proposalKind(compensated, order)).toBe('cancel');
    expect(proposalAgrees({ ...order, settleFeeFrom: 'buyer', settleFeeAmount: '1000000' }, 'cancel', compensated)).toBe(true);
    expect(proposalAgrees({ ...order, settleFeeFrom: 'seller', settleFeeAmount: '1000000' }, 'cancel', compensated)).toBe(false);
    const ruling = transfersOf((rulingProposal(ARBITER, order, 'buyer', FOUNDATION, 2_000, 'buyer')[1] as { proposed_ops: unknown[] }).proposed_ops);
    expect(proposalKind(ruling, order)).toBe('ruling');
    expect(proposalAgrees({ ...order, foundation: FOUNDATION, resolvedWinner: 'buyer', usdTo: 'buyer', rulingArbiter: ARBITER }, 'ruling', ruling)).toBe(true);
    expect(proposalAgrees({ ...order, foundation: FOUNDATION, resolvedWinner: 'seller', usdTo: 'buyer', rulingArbiter: ARBITER }, 'ruling', ruling)).toBe(false);
    expect(proposalAgrees({ ...order, resolvedWinner: 'buyer', usdTo: 'buyer', rulingArbiter: ARBITER }, 'ruling', ruling)).toBe(false);
    const current = { p: 'cwp2p' as const, v: 1 as const, t: 'params' as const, accept_secs: 900, transfer_secs: 900, pay_secs: 1800, release_secs: 1800, settle_secs: 7200, statement_secs: 43200, arb_secs: 86400, bond: BOND, bond_asset: '1.3.0', display_deposit: '1000000000', display_deposit_asset: '1.3.0', display_refund_secs: 2419200, max_order: '50000000', max_order_asset: '1.3.121', fiat: 'CNY' as const, asset: '1.3.121', pay: ['alipay' as const], ts: 1, foundation: FOUNDATION, platform: PLATFORM };
    expect(paramsForPublish(current, { foundation: '', reserve: '350000', now: 2 })).toBeNull();
    const again = paramsForPublish(current, { foundation: FOUNDATION, platform: PLATFORM, reserve: '350000', now: 2 });
    expect(again?.foundation).toBe(FOUNDATION);
    expect(again?.platform).toBe(PLATFORM);
    const kept = paramsForPublish(current, { foundation: FOUNDATION, platform: '', registrar: '', rating: '', reserve: '350000', now: 3, signer: PLATFORM });
    expect(kept?.registrar).toBeUndefined();
    const withAccounts = paramsForPublish({ ...current, registrar: REGISTRAR, rating_publisher: '1.2.611' }, { foundation: FOUNDATION, platform: '', registrar: '', rating: '', reserve: '350000', now: 3, signer: PLATFORM });
    expect(withAccounts?.registrar).toBe(REGISTRAR);
    expect(withAccounts?.rating_publisher).toBe('1.2.611');
    expect(withAccounts?.platform).toBe(PLATFORM);
    expect(paramsForPublish({ ...current, registrar: REGISTRAR }, { foundation: FOUNDATION, registrar: '', clearRegistrar: true, reserve: '350000', now: 4 })?.registrar).toBeUndefined();
  });

  it('带额外退款的提案仍能识别，裁决付款不算退回', () => {
    const third = '1.2.777';
    const usdOrder = { ...funded(), credits: [{ from: third, asset: '1.3.121', amount: '3' }] };
    const btsOrder = { ...funded(), credits: [{ from: third, asset: '1.3.0', amount: '8' }] };
    const cancel = transfersOf((cancelProposal(USER, funded(), 2_000)[1] as { proposed_ops: unknown[] }).proposed_ops);
    expect(proposalKind([...cancel, { from: ESCROW, to: third, amount: '3', asset: '1.3.121' }], usdOrder, REGISTRAR)).toBe('cancel');
    expect(proposalKind([...cancel, { from: ESCROW, to: third, amount: '8', asset: '1.3.0' }], btsOrder, REGISTRAR)).toBe('cancel');
    const feeOrder = { ...btsOrder, settleFeeFrom: 'buyer' as const, settleFeeAmount: '1000000' };
    const compensated = transfersOf((compensatedSettle(USER, feeOrder, 'buyer', '1000000', 2_000, extraRefunds(feeOrder, REGISTRAR))[1] as { proposed_ops: unknown[] }).proposed_ops);
    expect(proposalKind(compensated, feeOrder, REGISTRAR)).toBe('cancel');
    expect(proposalAgrees(feeOrder, 'cancel', compensated, extraRefunds(feeOrder, REGISTRAR))).toBe(true);
    expect(compensationFromTransfers(feeOrder, compensated, REGISTRAR)).toEqual({ feeFrom: 'buyer', feeAmount: '1000000' });
    const ruling = transfersOf((rulingProposal(ARBITER, funded(), 'buyer', FOUNDATION, 2_000, 'buyer')[1] as { proposed_ops: unknown[] }).proposed_ops);
    const open = { ...funded(), foundation: FOUNDATION };
    expect(proposalCheck(open, 'ruling', ruling, [])).toBe('pending');
    expect(proposalAgrees(open, 'ruling', ruling, [])).toBe(false);
    const wrong = ruling.map((item) => item.to === FOUNDATION ? { ...item, to: '1.2.888' } : item);
    expect(proposalCheck(open, 'ruling', wrong, [])).toBe('mismatch');
    const refunds = extraRefunds({ ...open, credits: [{ from: FOUNDATION, asset: '1.3.0', amount: '50' }, { from: third, asset: '1.3.0', amount: '8' }], payouts: [{ to: FOUNDATION, asset: '1.3.0', amount: '20000000' }] }, REGISTRAR);
    expect(refunds.find((row) => row.to === FOUNDATION)?.amount).toBe('50');
    expect(refunds.find((row) => row.to === third)?.amount).toBe('8');
  });

  it('分配记录从提案推导，没有基金会时不能声称已核对', () => {
    const buyer = transfersOf((rulingProposal(ARBITER, funded(), 'buyer', FOUNDATION, 2_000, 'buyer')[1] as { proposed_ops: unknown[] }).proposed_ops);
    const seller = transfersOf((rulingProposal(ARBITER, funded(), 'seller', FOUNDATION, 2_000, 'seller')[1] as { proposed_ops: unknown[] }).proposed_ops);
    expect(rulingFromTransfers(funded(), buyer)).toEqual({ winner: 'buyer', usdTo: 'buyer' });
    expect(rulingFromTransfers(funded(), seller)).toEqual({ winner: 'seller', usdTo: 'seller' });
    const both = [...buyer, { from: ESCROW, to: MERCHANT, amount: '75000000', asset: '1.3.0' }];
    expect(rulingFromTransfers(funded(), both)).toBeNull();
    const bothUsd = [...buyer, { from: ESCROW, to: MERCHANT, amount: USD_AMOUNT, asset: '1.3.121' }];
    expect(rulingFromTransfers(funded(), bothUsd)).toBeNull();
    const bare = { ...funded(), foundation: null };
    const wrong = buyer.map((item) => item.to === FOUNDATION ? { ...item, to: '1.2.888' } : item);
    expect(proposalCheck(bare, 'ruling', wrong, [])).toBe('unconfigured');
    expect(proposalCheck(bare, 'ruling', buyer, [])).toBe('unconfigured');
    resetSeq();
    const ad = sampleAd();
    const record = sampleOrder(ad);
    const placed = analyze([
      custom(1_000, USER, record, { trxId: TRX }),
      transfer(1_000, USER, ESCROW, BOND, '1.3.0'),
    ], { ...ctx(ad, 2_000), foundation: null, ads: undefined, foundationAds: new Map([[record.ad, ad]]) });
    const view = placed.orders[0];
    expect(view?.foundation).toBe(FOUNDATION);
    expect(proposalCheck({ ...view!, coinIn: USD_AMOUNT }, 'ruling', wrong, [])).toBe('mismatch');
    const edited = sampleAd({ foundation: '1.2.777', ts: 9 });
    const missed = analyze([
      custom(1_000, USER, record, { trxId: TRX }),
      transfer(1_000, USER, ESCROW, BOND, '1.3.0'),
    ], { ...ctx(edited, 2_000), foundation: null, ads: undefined, foundationAds: new Map([[record.ad, edited]]) });
    expect(missed.orders[0]?.foundation ?? null).toBeNull();
  });

  it('未结束订单的保证金不和被占用的保证金一起退', () => {
    const other = '1.2.201';
    const otherTrx = 'cd'.repeat(20);
    const ops = [
      { ...transfer(1_000, USER, ESCROW, BOND, '1.3.0'), trxId: TRX },
      { ...transfer(1_010, other, ESCROW, BOND, '1.3.0'), trxId: otherTrx },
    ];
    const back = refundsForEscrow(ops, ESCROW, { id: TRX, user: USER, bond: BOND });
    expect(back).toEqual([{ from: other, asset: '1.3.0', amount: BOND }]);
    expect(refundsForEscrow(ops, ESCROW, null).map((row) => row.from).sort()).toEqual([USER, other].sort());
    const bond = (block: number, index: number, trx?: string) => ({ blockNum: block, trxInBlock: index, opInTrx: 0, blockTime: block, ...(trx ? { trxId: trx } : {}), op: { type: 'transfer' as const, from: USER, to: ESCROW, amount: BOND, asset: '1.3.0' } });
    const located = refundsForEscrow([bond(10, 1, 'ab'.repeat(20)), bond(11, 0, 'cd'.repeat(20))], ESCROW, { id: 'b10.1', user: USER, bond: BOND });
    expect(located).toEqual([{ from: USER, asset: '1.3.0', amount: BOND }]);
    const sameUser = refundsForEscrow([bond(10, 1), bond(12, 2)], ESCROW, { id: 'ab'.repeat(20), user: USER, bond: BOND, blockNum: 10, trxInBlock: 1 });
    expect(sameUser).toEqual([{ from: USER, asset: '1.3.0', amount: BOND }]);
    const reserve = refundsForEscrow([
      bond(10, 1),
      { blockNum: 10, trxInBlock: 4, opInTrx: 0, blockTime: 10, op: { type: 'transfer' as const, from: REGISTRAR, to: ESCROW, amount: '350000', asset: '1.3.0' } },
    ], ESCROW, { id: 'ab'.repeat(20), user: USER, bond: BOND, blockNum: 10, trxInBlock: 1, registrar: REGISTRAR });
    expect(reserve).toEqual([]);
    expect(refundsForHeld(null, [bond(10, 1)], ESCROW, REGISTRAR).ok).toBe(false);
  });

  it('没有交易币时仍能写出裁决，记录写入后没有基金会也核对胜诉方', () => {
    const empty = { ...funded(), coinIn: '0' };
    const ruling = transfersOf((rulingProposal(ARBITER, empty, 'buyer', FOUNDATION, 2_000, 'seller')[1] as { proposed_ops: unknown[] }).proposed_ops);
    expect(ruling.some((item) => item.asset === '1.3.121')).toBe(false);
    expect(rulingFromTransfers(empty, ruling)).toEqual({ winner: 'buyer', usdTo: null });
    const recorded = { ...empty, foundation: null, resolvedWinner: 'buyer' as const, usdTo: null, rulingArbiter: ARBITER };
    expect(proposalCheck(recorded, 'ruling', ruling, [])).toBe('no_foundation');
    expect(proposalCheck({ ...empty, foundation: FOUNDATION }, 'ruling', ruling, [])).toBe('pending');
    expect(proposalCheck({ ...recorded, resolvedWinner: 'seller' }, 'ruling', ruling, [])).toBe('mismatch');
    const ad = sampleAd();
    expect(orderFoundation(null, sampleOrder(ad), [{ ref: `${MERCHANT}/a1`, ad }])).toBe(FOUNDATION);
    expect(orderFoundation(null, sampleOrder(ad), [{ ref: `${MERCHANT}/a1`, ad: sampleAd({ foundation: '1.2.777', ts: 9 }) }])).toBeNull();
    expect(orderFoundation(FOUNDATION, sampleOrder(ad), [])).toBe(FOUNDATION);
  });

  it('结束提案把权限交给存档账户，错误权限不能当成正常提案', () => {
    const archive = '1.2.640';
    const order = funded();
    const built = [
      releaseProposal(MERCHANT, ESCROW, USER, USER, MERCHANT, USD_AMOUNT, BOND, 2_000, [], archive),
      cancelProposal(USER, order, 2_000, [], archive),
      bondRefundProposal(USER, ESCROW, BOND, 2_000, [], archive),
      compensatedSettle(USER, order, null, '0', 2_000, [], archive),
      rulingProposal(ARBITER, order, 'buyer', FOUNDATION, 2_000, 'buyer', [], archive),
    ];
    for (const op of built) {
      const proposed = (op[1] as { proposed_ops: unknown[] }).proposed_ops;
      expect(handoffOf(updatesOf(proposed), ESCROW, archive)).toBe('ok');
      expect(proposed.filter((item) => Array.isArray(item) && item[0] === 'transfer').length).toBeGreaterThan(0);
    }
    expect(endingReserveShort('1000', '0', 3, '200', '500')).toBe(true);
    expect(endingReserveShort('350000', '0', 3, '200', '500')).toBe(false);
    const release = transfersOf((built[0]![1] as { proposed_ops: unknown[] }).proposed_ops);
    const good = updatesOf((built[0]![1] as { proposed_ops: unknown[] }).proposed_ops);
    expect(proposalAgrees(order, 'release', release, [], { updates: good, archive })).toBe(true);
    expect(proposalAgrees(order, 'release', release, [], { updates: [], archive })).toBe(false);
    expect(endingCanApprove('missing', false, 'release')).toBe(false);
    expect(endingCanApprove('ok', false, 'ruling')).toBe(true);
    expect(endingCanApprove('ok', null, 'ruling')).toBe(false);
    expect(endingCanApprove('missing', null, 'bond_refund')).toBe(false);
    const notLast = [...(built[0]![1] as { proposed_ops: unknown[] }).proposed_ops];
    notLast.unshift(notLast.pop());
    expect(handoffOf(updatesOf(notLast), ESCROW, archive, notLast)).toBe('wrong');
    expect(handoffOf(updatesOf((bondRefundProposal(USER, ESCROW, BOND, 2_000)[1] as { proposed_ops: unknown[] }).proposed_ops), ESCROW, archive)).toBe('missing');
    expect(endingCanApprove('ok', true, 'release')).toBe(false);
    expect(endingCanApprove('missing', true, 'bond_refund')).toBe(true);
    const open = archiveLedger({
      ops: [{ blockNum: 2, trxInBlock: 0, opInTrx: 0, blockTime: 2, op: { type: 'transfer', from: '1.2.777', to: ESCROW, amount: '40000', asset: '1.3.0' } }],
      escrow: ESCROW, registrar: REGISTRAR, archive, balance: '100000', transferFee: '200',
    });
    expect(open.ok && open.rows).toEqual([
      { to: '1.2.777', amount: '40000', asset: '1.3.0', kind: 'refund' },
      { to: archive, amount: '59800', asset: '1.3.0', kind: 'reserve' },
    ]);
    const after = archiveLedger({ ops: [], escrow: ESCROW, registrar: REGISTRAR, archive, balance: '200', transferFee: '200' });
    expect(after.ok && after.rows).toEqual([]);
    expect(archiveLedger({ ops: [], escrow: ESCROW, registrar: REGISTRAR, archive, balance: null, transferFee: '200' }).ok).toBe(false);
    expect(historyPageComplete(3)).toBe(true);
    expect(historyPageComplete(100)).toBe(false);
    expect(nodeHistoryList([])).toEqual([]);
    expect(() => nodeHistoryList(null)).toThrow(/history failed/);
    expect(() => nodeHistoryList({})).toThrow(/history failed/);
    const wrong = updatesOf([['account_update', { account: ESCROW, owner: { weight_threshold: 1, account_auths: [['1.2.9', 1]], key_auths: [], address_auths: [] }, active: { weight_threshold: 1, account_auths: [['1.2.9', 1]], key_auths: [], address_auths: [] } }]]);
    expect(proposalKind(release, order, null, { updates: wrong, archive })).toBeNull();
    expect(proposalAgrees(order, 'release', release, [], { updates: wrong, archive })).toBe(false);
    expect(globalSignerOk({ p: 'cwp2p', v: 1, t: 'params' } as never, [archive], PLATFORM, null, archive)).toBe(false);
    const published = { params: [{ payer: PLATFORM, record: { p: 'cwp2p' as const, v: 1 as const, t: 'params' as const, archive: '1.2.641' } as never, at: 2 }], arbiters: [], rules: [] };
    expect(resolveConfig({ ...p2pConfig, platformAccount: PLATFORM, archiveAccount: archive }, published).archiveConflict).toBe(true);
    expect(resolveConfig({ ...p2pConfig, platformAccount: p2pConfig.platformAccount, archiveAccount: p2pConfig.archiveAccount }, { params: [{ payer: p2pConfig.platformAccount!, record: { p: 'cwp2p' as const, v: 1 as const, t: 'params' as const, archive: '1.2.641' } as never, at: 2 }], arbiters: [], rules: [] }).archiveConflict).toBe(true);
    expect(resolveConfig({ ...p2pConfig, platformAccount: null, archiveAccount: null }, { params: [{ payer: '1.2.9', record: { archive: archive } as never, at: 1 }], arbiters: [], rules: [] }).archive).toBeNull();
    expect(resolveConfig({ ...p2pConfig, platformAccount: null }, { params: [{ payer: '1.2.9', record: { archive: archive } as never, at: 1 }], arbiters: [], rules: [] }).archive).toBe(p2pConfig.archiveAccount);
  });

  it('收回按实际可退余额计算，已结算保证金不混进来', () => {
    const archive = '1.2.640';
    const settled = { ...funded(), state: 'done' as const, terminal: true, fundsSettled: true, userBondOut: BOND, ended: { blockNum: 5, trxInBlock: 0, opInTrx: 0 }, payouts: [{ to: MERCHANT, asset: '1.3.0', amount: BOND }] };
    const prior = '1.2.777';
    const stray = '1.2.778';
    const listed = archiveLedger({
      ops: [
        { blockNum: 1, trxInBlock: 0, opInTrx: 0, blockTime: 1, op: { type: 'transfer', from: prior, to: ESCROW, amount: BOND, asset: '1.3.0' } },
        { blockNum: 2, trxInBlock: 0, opInTrx: 0, blockTime: 2, op: { type: 'transfer', from: USER, to: ESCROW, amount: BOND, asset: '1.3.0' } },
        { blockNum: 3, trxInBlock: 0, opInTrx: 0, blockTime: 3, op: { type: 'transfer', from: MERCHANT, to: ESCROW, amount: BOND, asset: '1.3.0' } },
        { blockNum: 4, trxInBlock: 0, opInTrx: 0, blockTime: 4, op: { type: 'transfer', from: ESCROW, to: USER, amount: BOND, asset: '1.3.0' } },
        { blockNum: 5, trxInBlock: 0, opInTrx: 0, blockTime: 5, op: { type: 'transfer', from: ESCROW, to: MERCHANT, amount: BOND, asset: '1.3.0' } },
        { blockNum: 6, trxInBlock: 0, opInTrx: 0, blockTime: 6, op: { type: 'transfer', from: stray, to: ESCROW, amount: '40000', asset: '1.3.0' } },
      ],
      escrow: ESCROW, registrar: REGISTRAR, archive, balance: '390000', transferFee: '200', orders: [settled],
    });
    expect(listed.ok && listed.rows).toEqual([
      { to: stray, amount: '40000', asset: '1.3.0', kind: 'refund' },
      { to: archive, amount: '349800', asset: '1.3.0', kind: 'reserve' },
    ]);
    expect(listed.ok && listed.short).toEqual([{ to: prior, amount: BOND, asset: '1.3.0' }]);
    expect(archiveSignShort([{ amount: '349800', asset: '1.3.0' }, { amount: '40000', asset: '1.3.0' }], [{ asset_id: '1.3.0', amount: '390000' }])).toBeNull();
    expect(archiveSignShort([{ amount: '390001', asset: '1.3.0' }], [{ asset_id: '1.3.0', amount: '390000' }])).toBe('short');
    expect(archiveSignShort([{ amount: '1', asset: '1.3.0' }], null)).toBe('unknown');
  });

  it('已分配的过期退回在登记账户未配置时仍按移交判断', () => {
    const multi = { weight_threshold: 3, account_auths: [[USER, 2], [MERCHANT, 2], [ARBITER, 1]] as [string, number][] };
    const sole = { weight_threshold: 1, account_auths: [[REGISTRAR, 1]] as [string, number][] };
    const archived = { weight_threshold: 1, account_auths: [['1.2.640', 1]] as [string, number][] };
    expect(escrowControl(multi, multi, null, null)).toBe('assigned');
    expect(escrowControl(archived, archived, null, '1.2.640')).toBe('assigned');
    expect(escrowControl(sole, sole, null, null)).toBe('unconfigured');
    expect(escrowControl(undefined, undefined, null, null)).toBe('unread');
    expect(endingCanApprove('ok', null, 'bond_refund')).toBe(false);
    expect(endingCanApprove('ok', null, 'release')).toBe(false);
    expect(endingCanApprove('ok', false, 'bond_refund')).toBe(true);
    expect(endingCanApprove('ok', false, 'release')).toBe(true);
    expect(endingCanApprove('missing', false, 'release')).toBe(false);
    expect(snapshotOrderRead({ customOps: [], esError: 'ES HTTP 500' })).toBe('node');
    expect(snapshotOrderRead({ customOps: [] })).toBe('empty');
    expect(snapshotOrderRead({ customOps: [{}] })).toBe('ready');
    expect(nodeDeskOrders({ ok: false })).toBe('failed');
    expect(nodeDeskOrders({ ok: true, partyGap: true, orders: [] })).toBe('failed');
    expect(nodeDeskOrders({ ok: true, partyGap: false, orders: [] })).toBe('empty');
  });

  it('过期没有终态位置时，过期后的转入不算保证金，下单前的转账也不算', () => {
    const archive = '1.2.640';
    const expired = {
      ...funded(), id: 'old', state: 'expired' as const, terminal: true, merchantBond: '0', userBond: BOND, userBondOut: BOND,
      orderTime: 1_000, acceptSecs: 900, endedTime: 1_900,
      blockNum: 5, trxInBlock: 1, opInTrx: 1,
    };
    const later = { ...expired, id: 'next', state: 'ordered' as const, terminal: false, blockNum: 10, trxInBlock: 0, opInTrx: 0, endedTime: undefined };
    const during = '1000';
    const late = (BigInt(BOND) - BigInt(during)).toString();
    const listed = archiveLedger({
      ops: [
        { blockNum: 5, trxInBlock: 1, opInTrx: 0, blockTime: 1_200, op: { type: 'transfer', from: USER, to: ESCROW, amount: BOND, asset: '1.3.0' } },
        { blockNum: 5, trxInBlock: 1, opInTrx: 2, blockTime: 1_200, op: { type: 'transfer', from: USER, to: ESCROW, amount: during, asset: '1.3.0' } },
        { blockNum: 8, trxInBlock: 0, opInTrx: 0, blockTime: 2_000, op: { type: 'transfer', from: USER, to: ESCROW, amount: late, asset: '1.3.0' } },
        { blockNum: 10, trxInBlock: 0, opInTrx: 0, blockTime: 1_800, op: { type: 'transfer', from: USER, to: ESCROW, amount: '3000', asset: '1.3.0' } },
      ],
      escrow: ESCROW, registrar: REGISTRAR, archive, balance: (BigInt(BOND) + 3000n + BigInt(late)).toString(), transferFee: '200',
      orders: [expired, later],
    });
    const refunded = (BigInt(BOND) + BigInt(late) + 3000n).toString();
    expect(listed.ok && listed.rows.find((row) => row.kind === 'refund')?.amount).toBe(refunded);
  });

  it('过期后的保证金退回仍算这笔订单，迟到转入退给用户', () => {
    const archive = '1.2.640';
    const expired = {
      ...funded(), id: 'old', state: 'expired' as const, terminal: true, merchantBond: '0', userBond: BOND, userBondOut: BOND,
      orderTime: 1_000, acceptSecs: 900, endedTime: 1_900, blockNum: 5, trxInBlock: 0, opInTrx: 0,
    };
    const late = '7000';
    const bondBack = { blockNum: 8, trxInBlock: 0, opInTrx: 0, blockTime: 2_500, op: { type: 'transfer' as const, from: ESCROW, to: USER, amount: BOND, asset: '1.3.0' } };
    const lateIn = { blockNum: 9, trxInBlock: 0, opInTrx: 0, blockTime: 2_600, op: { type: 'transfer' as const, from: USER, to: ESCROW, amount: late, asset: '1.3.0' } };
    const listed = archiveLedger({
      ops: [
        { blockNum: 5, trxInBlock: 0, opInTrx: 1, blockTime: 1_200, op: { type: 'transfer', from: USER, to: ESCROW, amount: BOND, asset: '1.3.0' } },
        bondBack,
        lateIn,
      ],
      escrow: ESCROW, registrar: REGISTRAR, archive, balance: '357000', transferFee: '200', orders: [expired],
    });
    expect(listed.ok && listed.rows).toEqual([
      { to: USER, amount: late, asset: '1.3.0', kind: 'refund' },
      { to: archive, amount: '349800', asset: '1.3.0', kind: 'reserve' },
    ]);
    const next = { ...expired, id: 'next', state: 'ordered' as const, terminal: false, blockNum: 12, trxInBlock: 0, opInTrx: 0, endedTime: undefined, userBondOut: '0' };
    const again = archiveLedger({
      ops: [
        { blockNum: 5, trxInBlock: 0, opInTrx: 1, blockTime: 1_200, op: { type: 'transfer', from: USER, to: ESCROW, amount: BOND, asset: '1.3.0' } },
        bondBack,
        lateIn,
        { blockNum: 12, trxInBlock: 0, opInTrx: 1, blockTime: 3_000, op: { type: 'transfer', from: USER, to: ESCROW, amount: BOND, asset: '1.3.0' } },
      ],
      escrow: ESCROW, registrar: REGISTRAR, archive, balance: (357_000n + BigInt(BOND)).toString(), transferFee: '200', orders: [expired, next],
    });
    expect(again.ok && again.rows.find((row) => row.kind === 'refund')).toEqual({ to: USER, amount: (BigInt(BOND) + BigInt(late)).toString(), asset: '1.3.0', kind: 'refund' });
  });

  it('从新到旧的历史里，订单结束后的迟到转入仍退回', () => {
    const archive = '1.2.640';
    const settled = {
      ...funded(), state: 'done' as const, terminal: true, fundsSettled: true, userBondOut: BOND, coinIn: USD_AMOUNT,
      blockNum: 2, trxInBlock: 0, ended: { blockNum: 5, trxInBlock: 0, opInTrx: 2 },
      payouts: [
        { to: USER, asset: '1.3.0', amount: BOND },
        { to: MERCHANT, asset: '1.3.0', amount: BOND },
        { to: USER, asset: '1.3.121', amount: USD_AMOUNT },
      ],
    };
    const lateBts = '8000';
    const lateUsd = '5000';
    const listed = archiveLedger({
      ops: [
        { blockNum: 9, trxInBlock: 0, opInTrx: 0, blockTime: 9, op: { type: 'transfer', from: MERCHANT, to: ESCROW, amount: lateUsd, asset: '1.3.121' } },
        { blockNum: 8, trxInBlock: 0, opInTrx: 0, blockTime: 8, op: { type: 'transfer', from: USER, to: ESCROW, amount: lateBts, asset: '1.3.0' } },
        { blockNum: 5, trxInBlock: 0, opInTrx: 2, blockTime: 5, op: { type: 'transfer', from: ESCROW, to: USER, amount: USD_AMOUNT, asset: '1.3.121' } },
        { blockNum: 5, trxInBlock: 0, opInTrx: 1, blockTime: 5, op: { type: 'transfer', from: ESCROW, to: USER, amount: BOND, asset: '1.3.0' } },
        { blockNum: 5, trxInBlock: 0, opInTrx: 0, blockTime: 5, op: { type: 'transfer', from: ESCROW, to: MERCHANT, amount: BOND, asset: '1.3.0' } },
        { blockNum: 4, trxInBlock: 0, opInTrx: 1, blockTime: 4, op: { type: 'transfer', from: MERCHANT, to: ESCROW, amount: USD_AMOUNT, asset: '1.3.121' } },
        { blockNum: 4, trxInBlock: 0, opInTrx: 0, blockTime: 4, op: { type: 'transfer', from: MERCHANT, to: ESCROW, amount: BOND, asset: '1.3.0' } },
        { blockNum: 2, trxInBlock: 0, opInTrx: 0, blockTime: 2, op: { type: 'transfer', from: USER, to: ESCROW, amount: BOND, asset: '1.3.0' } },
      ],
      escrow: ESCROW, registrar: REGISTRAR, archive, balance: '358000', transferFee: '200',
      balances: [{ asset: '1.3.121', amount: lateUsd }],
      orders: [settled],
    });
    expect(listed.ok && listed.short).toEqual([]);
    expect(listed.ok && listed.rows).toEqual([
      { to: USER, amount: lateBts, asset: '1.3.0', kind: 'refund' },
      { to: MERCHANT, amount: lateUsd, asset: '1.3.121', kind: 'refund' },
      { to: archive, amount: '349800', asset: '1.3.0', kind: 'reserve' },
    ]);
  });

  it('ES 失败时按存档或登记账户读出全部订单，不按当事方筛选', async () => {
    const archive = '1.2.640';
    const json = (result: unknown) => new Response(JSON.stringify({ result }), { status: 200, headers: { 'content-type': 'application/json' } });
    const orderOp = { id: '1.11.5', block_num: 2, trx_in_block: 0, op_in_trx: 1, block_time: '1970-01-01T00:00:02', op: [35, { payer: USER, required_auths: [], data: encodeEventData(sampleOrder()) }] };
    const bondOp = { id: '1.11.4', block_num: 2, trx_in_block: 0, op_in_trx: 0, block_time: '1970-01-01T00:00:02', op: [0, { from: USER, to: ESCROW, amount: { amount: '1', asset_id: '1.3.0' } }] };
    const deskFetch = (login: string, brokenUser = false) => async (url: string, init?: { body?: string }) => {
      if (String(url).includes('_search')) return new Response('no', { status: 500 });
      const body = JSON.parse(String(init?.body ?? '{}')) as { params?: [string, string, unknown[]] };
      const method = body.params?.[1];
      const args = body.params?.[2] ?? [];
      if (method === 'get_account_references') return json(args[0] === login ? [ESCROW] : []);
      if (method === 'get_account_history_operations') {
        const [account, opType] = args;
        if (account === ESCROW && opType === 0) return json([bondOp]);
        if (account === USER && opType === 35) return json(brokenUser ? null : [orderOp]);
        return json([]);
      }
      return json(null);
    };
    for (const login of [archive, REGISTRAR]) {
      const found = await ordersForDesk({ customOps: [], esError: 'ES HTTP 500' }, ctx(sampleAd(), 10_000), login, p2pConfig, deskFetch(login));
      expect(found.failed).toBe(false);
      expect(found.orders.some((order) => order.parties.user === USER && order.order.escrow === ESCROW)).toBe(true);
    }
    const failed = await ordersForDesk({ customOps: [], esError: 'ES HTTP 500' }, ctx(sampleAd(), 10_000), archive, p2pConfig, async (url) => {
      if (String(url).includes('_search')) return new Response('no', { status: 500 });
      return json(null);
    });
    expect(failed).toEqual({ orders: [], failed: true });
    const incomplete = await ordersForDesk({ customOps: [], esError: 'ES HTTP 500' }, ctx(sampleAd(), 10_000), REGISTRAR, p2pConfig, deskFetch(REGISTRAR, true));
    expect(incomplete).toEqual({ orders: [], failed: true });
  });

  it('节点历史翻到读完，正好满页再确认一页，一个账户失败不影响其它订单', async () => {
    expect(esReadDecision(4, 100)).toBe('continue');
    expect(esReadDecision(5, 0)).toBe('done');
    expect(esReadDecision(5, 100)).toBe('truncated');
    expect(historyStartBefore('1.11.200')).toBe('1.11.199');
    expect(historyStartBefore('1.11.1')).toBeNull();
    const starts: string[] = [];
    const page = await readPagedHistory(async (start) => {
      starts.push(start);
      if (start === '1.11.0') return Array.from({ length: 100 }, (_, index) => ({ id: `1.11.${200 - index}` }));
      return [];
    }, 5);
    expect(starts).toEqual(['1.11.0', '1.11.100']);
    expect(page).toHaveLength(100);
    await expect(readPagedHistory(async () => Array.from({ length: 100 }, (_, index) => ({ id: `1.11.${1000 - index}` })), 1)).rejects.toThrow(/incomplete history/);
    const second = '1.2.401';
    const rows = await ordersFromSnapshot({
      customOps: [
        custom(1_000, USER, sampleOrder(), { trxId: TRX }),
        custom(1_001, USER, sampleOrder(sampleAd(), { escrow: second }), { trxId: 'cd'.repeat(20) }),
      ],
    }, ctx(sampleAd(), 2_000), p2pConfig, async (url, init) => {
      if (String(url).includes('_search')) return new Response('no', { status: 500 });
      const body = JSON.parse(String(init?.body ?? '{}')) as { params?: [string, string, unknown[]] };
      const account = body.params?.[2]?.[0];
      const result = account === second ? null : [];
      return new Response(JSON.stringify({ result }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    expect(rows.find((order) => order.order.escrow === ESCROW)?.transferGap).toBeUndefined();
    expect(rows.find((order) => order.order.escrow === second)?.transferGap).toBe(true);
  });

  it('买家败诉后托管账户不再被挡住，登记账户的转入也不退', () => {
    const ruled = { ...funded(), state: 'ruled' as const, terminal: true, userBondOut: '0', orderTime: 1_000 };
    expect(blockedEscrows([ruled], 2_000).has(ESCROW)).toBe(false);
    expect(userOrderStatus(ruled, USER, { owner: { weight_threshold: 1, account_auths: [[REGISTRAR, 1]], key_auths: [], address_auths: [] }, active: { weight_threshold: 1, account_auths: [[REGISTRAR, 1]], key_auths: [], address_auths: [] }, registrar: REGISTRAR })).toBeNull();
    const rows = refundsForEscrow([
      { blockNum: 1, trxInBlock: 0, opInTrx: 0, blockTime: 1, op: { type: 'transfer', from: USER, to: ESCROW, amount: '8', asset: '1.3.0' } },
      { blockNum: 1, trxInBlock: 1, opInTrx: 0, blockTime: 1, op: { type: 'transfer', from: REGISTRAR, to: ESCROW, amount: '350000', asset: '1.3.0' } },
    ], ESCROW, null, REGISTRAR);
    expect(rows).toEqual([{ from: USER, asset: '1.3.0', amount: '8' }]);
  });
});

function flipCipherByte(cipher: string): string {
  const raw = Uint8Array.from(atob(cipher), (ch) => ch.charCodeAt(0));
  const index = Math.floor(raw.length / 2);
  raw[index] = (raw[index] ?? 0) ^ 0xff;
  let text = '';
  for (const byte of raw) text += String.fromCharCode(byte);
  return btoa(text);
}

function funded(): OrderView {
  const order = sampleOrder();
  return {
    id: TRX, state: 'locked', parties: { side: 'sell', merchant: MERCHANT, user: USER, coinSeller: MERCHANT, coinBuyer: USER, fiatPayer: USER },
    order, orderTime: 1_000, acceptTime: 1_100, lockTime: 1_200, paidTime: null, settleStarted: null, offerBy: null, settleSecs: 7_200,
    fundsSettled: false, terminal: false, userBond: BOND, merchantBond: BOND, coinIn: USD_AMOUNT, userBondOut: '0', disputeTime: null, resolvedTime: null, resolvedWinner: null, resolvedReason: null, credits: [],
    acceptSecs: 900, transferSecs: 900, paySecs: 1_800, releaseSecs: 1_800, ignored: [],
  };
}
