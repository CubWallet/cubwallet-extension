/// <reference types="chrome" />

declare const __LAVAMOAT__: boolean;
declare const __SMOKE__: boolean;

interface CubWalletNativeBridge {
  postMessage(payload: string): void;
}

interface Window {
  CubWalletNative?: CubWalletNativeBridge;
  cubwallet?: unknown;
  bitshares?: unknown;
  __cubwalletDeliver?: (payload: unknown) => void;
  __CUB_APPROVAL_ID__?: string;
}
