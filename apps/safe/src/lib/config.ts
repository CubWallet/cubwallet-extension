export const MAINNET_CHAIN_ID = '4018d7844c78f6a6c41c6a552b898022310fc5dec06da467ee7905a8dad512c8';
export const NODE_URLS = ['https://api.bts.mobi', 'https://api.bitshares.dev'];
export const QUEUE_URL = (import.meta.env.VITE_SAFE_QUEUE_URL ?? '').trim().replace(/\/+$/, '');
export const LOCAL_QUEUE_KEY = 'cubwallet-safe-queue-v1';
