import { parseAmount } from '../../../../src/lib/amount';
import {
  DEFAULT_EXPIRATION_SEC, expirationFromHead, signedJson, taposFromHead, type QueueTransaction,
} from './safe-tx';
import { getHead, requiredFee, resolveAccount, resolveAsset } from './node';
import { b64ToHex, encryptMemo, type Provider } from './wallet';

export interface TransferInput {
  from: string;
  to: string;
  asset: string;
  amount: string;
  memo?: string;
  expirationSec?: number;
  provider?: Provider | null;
}

export async function buildTransfer(input: TransferInput): Promise<{ account: string; transaction: QueueTransaction }> {
  const from = await resolveAccount(input.from);
  const to = await resolveAccount(input.to);
  const asset = await resolveAsset(input.asset || 'BTS');
  const amount = parseAmount(input.amount, asset.precision).toString();
  const seconds = input.expirationSec ?? DEFAULT_EXPIRATION_SEC;
  const head = await getHead();
  const tapos = taposFromHead(head.head_block_number, head.head_block_id);
  const expiration = expirationFromHead(head.time, seconds);

  const draftOp: [number, Record<string, unknown>] = [0, {
    fee: { amount: 0, asset_id: '1.3.0' },
    from: from.id,
    to: to.id,
    amount: { amount, asset_id: asset.id },
    extensions: [],
  }];

  const memoText = input.memo?.trim() ?? '';
  if (memoText) {
    if (!input.provider) throw new Error('填写备注前请先连接小熊钱包。备注要用付款账户的备注密钥加密，页面拿不到私钥。');
    const sealed = await encryptMemo(input.provider, from.id, to.id, memoText);
    draftOp[1].memo = {
      from: sealed.from,
      to: sealed.to,
      nonce: sealed.nonce,
      message: b64ToHex(sealed.cipher),
    };
  }

  const fee = await requiredFee(draftOp);
  draftOp[1].fee = fee;

  return {
    account: from.id,
    transaction: signedJson({
      ref_block_num: tapos.ref_block_num,
      ref_block_prefix: tapos.ref_block_prefix,
      expiration,
      operations: [draftOp],
      extensions: [],
    }, []),
  };
}
