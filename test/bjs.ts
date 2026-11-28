// bitsharesjs is CommonJS; load via createRequire for reference vectors.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ws = require('bitsharesjs-ws');
ws.ChainConfig.setPrefix('BTS');
export const bjs = require('bitsharesjs');
