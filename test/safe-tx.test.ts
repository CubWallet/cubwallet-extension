import { describe, expect, it } from 'vitest';
import { bytesToHex, hexToBytes } from '../src/lib/bytes';
import { publicKeyFromPrivate, publicKeyToString, randomPrivateKey } from '../src/lib/keys';
import { serializeTransaction, signedTransactionT, type Transaction } from '../src/lib/ops';
import { Writer } from '../src/lib/serializer';
import {
  DEFAULT_EXPIRATION_SEC, MAINNET_CHAIN_ID, WALLET_MAX_EXPIRATION_SEC, assertSignaturesRecoverable,
  digestIncludingSignatureArray, exceedsWalletExpiration, mergeQueueSignatures,
  parseQueueTransaction, recoverPubs, signingDigestForTx, txidOf, unsignedBytesFromNodeHex, unsignedTxBytes,
} from '../apps/safe/src/lib/safe-tx';
import { recoverPublicKey, signTransactionBytes, signingDigest, transactionId } from '../src/lib/tx';

function sampleTx(): Transaction {
  return {
    ref_block_num: 4321,
    ref_block_prefix: 998877,
    expiration: '2026-12-22T18:00:00',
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

function nodeHexOf(tx: Transaction, signatures: string[] = []): string {
  const w = new Writer();
  signedTransactionT.write(w, { ...tx, signatures } as never);
  return bytesToHex(w.finish());
}

describe('默认过期时间', () => {
  it('默认 50 分钟，不超过钱包 1 小时上限', () => {
    expect(DEFAULT_EXPIRATION_SEC).toBe(3000);
    expect(DEFAULT_EXPIRATION_SEC).toBeLessThan(WALLET_MAX_EXPIRATION_SEC);
    const now = Date.parse('2026-12-21T18:00:00Z');
    expect(exceedsWalletExpiration('2026-12-21T18:50:00', now)).toBe(false);
    expect(exceedsWalletExpiration('2026-12-21T20:00:00', now)).toBe(true);
  });
});

describe('签名摘要去掉签名数组', () => {
  it('serializeTransaction 不含空签名数组的 00，节点十六进制末尾才有', () => {
    const tx = sampleTx();
    const unsigned = unsignedTxBytes(tx);
    const nodeHex = nodeHexOf(tx, []);
    expect(nodeHex.endsWith('00')).toBe(true);
    expect(nodeHex).toBe(`${bytesToHex(unsigned)}00`);
    expect(bytesToHex(unsignedBytesFromNodeHex(nodeHex))).toBe(bytesToHex(unsigned));
    expect(bytesToHex(serializeTransaction(tx))).toBe(bytesToHex(unsigned));
  });

  it('正确摘要能恢复签名公钥，把末尾 00 算进去会得到另一把钥匙', () => {
    const priv = randomPrivateKey();
    const pub = publicKeyToString(publicKeyFromPrivate(priv));
    const tx = sampleTx();
    const unsigned = unsignedTxBytes(tx);
    const [sig] = signTransactionBytes(MAINNET_CHAIN_ID, unsigned, [priv]);
    const nodeHex = nodeHexOf(tx, []);
    expect(recoverPubs(MAINNET_CHAIN_ID, unsigned, [sig!])).toEqual([pub]);
    const wrongDigest = digestIncludingSignatureArray(MAINNET_CHAIN_ID, nodeHex);
    const rightDigest = signingDigest(MAINNET_CHAIN_ID, unsigned);
    expect(bytesToHex(wrongDigest)).not.toBe(bytesToHex(rightDigest));
    const recoveredWrong = publicKeyToString(recoverPublicKey(wrongDigest, hexToBytes(sig!)));
    expect(recoveredWrong).not.toBe(pub);
    expect(bytesToHex(signingDigestForTx(MAINNET_CHAIN_ID, tx))).toBe(bytesToHex(rightDigest));
    expect(txidOf(tx)).toBe(transactionId(unsigned));
  });
});

describe('签名合并', () => {
  it('去重且不改交易字段', () => {
    const privA = randomPrivateKey();
    const privB = randomPrivateKey();
    const tx = sampleTx();
    const bytes = unsignedTxBytes(tx);
    const [sigA] = signTransactionBytes(MAINNET_CHAIN_ID, bytes, [privA]);
    const [sigB] = signTransactionBytes(MAINNET_CHAIN_ID, bytes, [privB]);
    const parsed = parseQueueTransaction({ ...tx, signatures: [sigA, sigA] });
    expect(parsed.tx.signatures).toEqual([sigA]);
    expect(parsed.tx.ref_block_num).toBe(tx.ref_block_num);
    expect(parsed.tx.expiration).toBe(tx.expiration);
    expect(parsed.tx.operations).toEqual(parseQueueTransaction(tx).tx.operations);
    const merged = mergeQueueSignatures(parsed.tx.signatures, [sigA!, sigB!]);
    expect(merged).toEqual([sigA, sigB]);
    expect(assertSignaturesRecoverable(MAINNET_CHAIN_ID, bytes, merged)).toHaveLength(2);
  });

  it('拒绝无法恢复的签名', () => {
    const tx = sampleTx();
    const bytes = unsignedTxBytes(tx);
    expect(() => assertSignaturesRecoverable(MAINNET_CHAIN_ID, bytes, ['11'.repeat(65)])).toThrow(/签名/);
  });
});
