/**
 * 交易 ID = sha256(未签名交易) 的前 20 字节。
 * 节点的 account_history 不返回 trx_id；用 get_transaction 取回交易后按这个规则计算，
 * 结果与 ES block_data.trx_id 相同。
 */
import type { Transaction } from '../../../../src/lib/ops';

export async function transactionIdOfNodeTransaction(tx: Record<string, unknown>): Promise<string> {
  const { serializeTransaction } = await import('../../../../src/lib/ops');
  const { transactionId } = await import('../../../../src/lib/tx');
  const { operation_results: _results, signatures: _signatures, ...unsigned } = tx;
  return transactionId(serializeTransaction(unsigned as unknown as Transaction));
}
