import {
  T, Writer, Reader, struct, protocolId, int64, uint8, uint16, uint32, uint64, bool, publicKey, varbytes,
  optional, map, set, array, timePointSec, emptyExtensions, extension, idInstance, pubOrder, voteId, voteOrder,
  emptyAddressAuths, fixedBytes,
} from './serializer';

export const assetT = struct('asset', [
  ['amount', int64],
  ['asset_id', protocolId('asset')],
]);

export const memoT = struct('memo_data', [
  ['from', publicKey],
  ['to', publicKey],
  ['nonce', uint64],
  ['message', varbytes],
]);

export const authorityT = struct('authority', [
  ['weight_threshold', uint32],
  ['account_auths', map(protocolId('account'), uint16, idInstance)],
  ['key_auths', map(publicKey, uint16, pubOrder)],
  ['address_auths', emptyAddressAuths],
]);

export const accountOptionsT = struct('account_options', [
  ['memo_key', publicKey],
  ['voting_account', protocolId('account')],
  ['num_witness', uint16],
  ['num_committee', uint16],
  ['votes', set(voteId, voteOrder)],
  ['extensions', emptyExtensions],
]);

export type Risk = 'normal' | 'medium' | 'high';

export interface OpDef {
  id: number;
  name: string;
  label: string;
  type: T<Record<string, unknown>>;
  /** account field(s) whose active authority must sign */
  signer: string;
  baseRisk: Risk;
}

const defs: OpDef[] = [
  {
    id: 0, name: 'transfer', label: '转账', signer: 'from', baseRisk: 'normal',
    type: struct('transfer', [
      ['fee', assetT], ['from', protocolId('account')], ['to', protocolId('account')], ['amount', assetT],
      ['memo', optional(memoT)], ['extensions', emptyExtensions],
    ]),
  },
  {
    id: 1, name: 'limit_order_create', label: '挂单(限价单)', signer: 'seller', baseRisk: 'normal',
    type: struct('limit_order_create', [
      ['fee', assetT], ['seller', protocolId('account')], ['amount_to_sell', assetT], ['min_to_receive', assetT],
      ['expiration', timePointSec], ['fill_or_kill', bool], ['extensions', emptyExtensions],
    ]),
  },
  {
    id: 2, name: 'limit_order_cancel', label: '撤单', signer: 'fee_paying_account', baseRisk: 'normal',
    type: struct('limit_order_cancel', [
      ['fee', assetT], ['fee_paying_account', protocolId('account')], ['order', protocolId('limit_order')],
      ['extensions', emptyExtensions],
    ]),
  },
  {
    id: 3, name: 'call_order_update', label: '调整抵押债仓', signer: 'funding_account', baseRisk: 'medium',
    type: struct('call_order_update', [
      ['fee', assetT], ['funding_account', protocolId('account')], ['delta_collateral', assetT], ['delta_debt', assetT],
      ['extensions', extension([['target_collateral_ratio', uint16]])],
    ]),
  },
  {
    id: 6, name: 'account_update', label: '修改账户(权限/投票/备注密钥)', signer: 'account', baseRisk: 'high',
    type: struct('account_update', [
      ['fee', assetT], ['account', protocolId('account')], ['owner', optional(authorityT)], ['active', optional(authorityT)],
      ['new_options', optional(accountOptionsT)], ['extensions', emptyExtensions],
    ]),
  },
  {
    id: 7, name: 'account_whitelist', label: '账户白/黑名单', signer: 'authorizing_account', baseRisk: 'medium',
    type: struct('account_whitelist', [
      ['fee', assetT], ['authorizing_account', protocolId('account')], ['account_to_list', protocolId('account')],
      ['new_listing', uint8], ['extensions', emptyExtensions],
    ]),
  },
  {
    id: 8, name: 'account_upgrade', label: '升级为终身会员', signer: 'account_to_upgrade', baseRisk: 'medium',
    type: struct('account_upgrade', [
      ['fee', assetT], ['account_to_upgrade', protocolId('account')], ['upgrade_to_lifetime_member', bool],
      ['extensions', emptyExtensions],
    ]),
  },
  {
    id: 14, name: 'asset_issue', label: '发行资产', signer: 'issuer', baseRisk: 'medium',
    type: struct('asset_issue', [
      ['fee', assetT], ['issuer', protocolId('account')], ['asset_to_issue', assetT], ['issue_to_account', protocolId('account')],
      ['memo', optional(memoT)], ['extensions', emptyExtensions],
    ]),
  },
  {
    id: 15, name: 'asset_reserve', label: '销毁资产(不可逆)', signer: 'payer', baseRisk: 'high',
    type: struct('asset_reserve', [
      ['fee', assetT], ['payer', protocolId('account')], ['amount_to_reserve', assetT], ['extensions', emptyExtensions],
    ]),
  },
  {
    id: 33, name: 'vesting_balance_withdraw', label: '提取锁仓余额', signer: 'owner', baseRisk: 'normal',
    type: struct('vesting_balance_withdraw', [
      ['fee', assetT], ['vesting_balance', protocolId('vesting_balance')], ['owner', protocolId('account')], ['amount', assetT],
    ]),
  },
  {
    id: 38, name: 'override_transfer', label: '发行人强制转移', signer: 'issuer', baseRisk: 'high',
    type: struct('override_transfer', [
      ['fee', assetT], ['issuer', protocolId('account')], ['from', protocolId('account')], ['to', protocolId('account')],
      ['amount', assetT], ['memo', optional(memoT)], ['extensions', emptyExtensions],
    ]),
  },
  {
    id: 63, name: 'liquidity_pool_exchange', label: '流动池兑换', signer: 'account', baseRisk: 'normal',
    type: struct('liquidity_pool_exchange', [
      ['fee', assetT], ['account', protocolId('account')], ['pool', protocolId('liquidity_pool')], ['amount_to_sell', assetT],
      ['min_to_receive', assetT], ['extensions', emptyExtensions],
    ]),
  },
];

export const OPS_BY_ID = new Map(defs.map((d) => [d.id, d]));
export const OPS_BY_NAME = new Map(defs.map((d) => [d.name, d]));
export const SUPPORTED_OPS = defs;

export type Operation = [number, Record<string, unknown>];

export const operationT: T<Operation> = {
  name: 'operation',
  write: (w, v) => {
    if (!Array.isArray(v) || v.length !== 2) throw new Error('operation must be [type, data]');
    let id = v[0] as number | string;
    if (typeof id === 'string') {
      const d = OPS_BY_NAME.get(id);
      if (!d) throw new Error(`不支持的操作类型: ${id}`);
      id = d.id;
    }
    const def = OPS_BY_ID.get(id);
    if (!def) throw new Error(`不支持的操作类型 id=${id}(未知操作一律拒绝)`);
    w.varint32(def.id);
    def.type.write(w, v[1]);
  },
  read: (r) => {
    const id = r.varint32();
    const def = OPS_BY_ID.get(id);
    if (!def) throw new Error(`不支持的操作类型 id=${id}(未知操作一律拒绝)`);
    return [id, def.type.read(r)];
  },
};

export interface Transaction {
  ref_block_num: number;
  ref_block_prefix: number;
  expiration: string;
  operations: Operation[];
  extensions: unknown[];
  signatures?: string[];
}

export const transactionT = struct<Transaction & Record<string, unknown>>('transaction', [
  ['ref_block_num', uint16],
  ['ref_block_prefix', uint32],
  ['expiration', timePointSec],
  ['operations', array(operationT)],
  ['extensions', emptyExtensions],
]);

export const signedTransactionT = struct<Transaction & Record<string, unknown>>('signed_transaction', [
  ['ref_block_num', uint16],
  ['ref_block_prefix', uint32],
  ['expiration', timePointSec],
  ['operations', array(operationT)],
  ['extensions', emptyExtensions],
  ['signatures', array(fixedBytes(65))],
]);

export function serializeTransaction(tx: Transaction): Uint8Array {
  const w = new Writer();
  const { signatures: _s, ...unsigned } = tx;
  transactionT.write(w, unsigned as any);
  return w.finish();
}

export function deserializeTransaction(bytes: Uint8Array, prefix = 'BTS'): Transaction {
  const r = new Reader(bytes, prefix);
  const tx = transactionT.read(r) as Transaction;
  r.assertDone();
  if (!tx.extensions) tx.extensions = [];
  return tx;
}

/** Normalize op names to ids (so dApps may pass ["transfer", {...}]). */
export function normalizeOperations(ops: unknown): Operation[] {
  if (!Array.isArray(ops) || ops.length === 0) throw new Error('operations 不能为空');
  if (ops.length > 10) throw new Error('单笔交易最多 10 个操作');
  return ops.map((op) => {
    if (!Array.isArray(op) || op.length !== 2 || typeof op[1] !== 'object' || op[1] === null) throw new Error('operation must be [type, data]');
    const t = op[0];
    const def = typeof t === 'string' ? OPS_BY_NAME.get(t) : OPS_BY_ID.get(t as number);
    if (!def) throw new Error(`不支持的操作类型: ${String(t)}(未知操作一律拒绝)`);
    return [def.id, { ...(op[1] as Record<string, unknown>) }];
  });
}

export function signerOf(op: Operation): string {
  const def = OPS_BY_ID.get(op[0]);
  if (!def) throw new Error('unknown op');
  const v = op[1][def.signer];
  if (typeof v !== 'string') throw new Error('missing signer field');
  return v;
}

export { Reader, Writer };
