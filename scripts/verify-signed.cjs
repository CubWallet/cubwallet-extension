// Verifies a signed transaction (JSON on stdin) with bitsharesjs: re-serializes it
// independently and checks the signature recovers the expected public key.
const ws = require('bitsharesjs-ws'); ws.ChainConfig.setPrefix('BTS');
const { ops, Signature, PrivateKey } = require('bitsharesjs');
const [chainId, wif] = process.argv.slice(2);
const tx = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const { signatures, ...unsigned } = tx;
const buf = ops.transaction.toBuffer(ops.transaction.fromObject(unsigned));
const expected = PrivateKey.fromWif(wif).toPublicKey().toString();
const msg = Buffer.concat([Buffer.from(chainId, 'hex'), buf]);
const okAll = signatures.every((s) => Signature.fromHex(s).recoverPublicKeyFromBuffer(msg).toString() === expected);
console.log(JSON.stringify({ ok: okAll, expected, n: signatures.length }));
process.exit(okAll ? 0 : 1);
