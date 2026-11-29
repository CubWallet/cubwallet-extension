import type { WalletState } from '../lib/messages';
export interface Nav {
  go: (route: string, arg?: string) => void;
  back: () => void;
  home: () => void;
  setState: (s: WalletState) => void;
}
