// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { dappProviderScript } from '../apps/android/src/dapp-provider';

describe('android dapp provider injection', () => {
  it('exposes window.cubwallet and window.bitshares with the extension request API', async () => {
    const posted: unknown[] = [];
    (window as any).CubWalletNative = {
      postMessage: (payload: string) => posted.push(JSON.parse(payload)),
    };
    // eslint-disable-next-line no-eval
    eval(dappProviderScript());
    const provider = (window as any).cubwallet;
    expect(provider).toBe((window as any).bitshares);
    expect(provider.isCubWallet).toBe(true);
    expect(provider.isBtsWallet).toBe(true);

    const pending = provider.request({ method: 'bts_chainId' });
    expect(posted).toEqual([{ id: 1, method: 'bts_chainId', params: undefined }]);
    (window as any).__cubwalletDeliver({ type: 'response', id: 1, result: { chainId: 'abc', network: 'mainnet' } });
    await expect(pending).resolves.toEqual({ chainId: 'abc', network: 'mainnet' });
  });

  it('rejects when the native bridge is missing', async () => {
    (window as any).CubWalletNative = undefined;
    await expect((window as any).cubwallet.request({ method: 'bts_accounts' })).rejects.toThrow(/native bridge missing/);
  });
});
