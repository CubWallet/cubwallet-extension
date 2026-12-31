/** Capacitor 原生插件封装。浏览器预览时方法会失败，由界面提示改用系统浏览器。 */
import { Capacitor, registerPlugin } from '@capacitor/core';

export interface DappBrowserPlugin {
  prepare(opts: { providerJs: string }): Promise<void>;
  open(opts: { url: string; top?: number; bottom?: number }): Promise<void>;
  navigate(opts: { url: string }): Promise<void>;
  setVisible(opts: { visible: boolean }): Promise<void>;
  setFrame(opts: { top: number; bottom: number }): Promise<void>;
  goBack(): Promise<{ wentBack: boolean }>;
  close(): Promise<void>;
  evaluate(opts: { js: string }): Promise<void>;
  addListener(event: 'page', cb: (ev: { url: string; title?: string; canGoBack?: boolean }) => void): Promise<{ remove: () => void }>;
  addListener(event: 'request', cb: (ev: { payload: string; url: string }) => void): Promise<{ remove: () => void }>;
  addListener(event: 'closed', cb: () => void): Promise<{ remove: () => void }>;
}

export const DappBrowser = registerPlugin<DappBrowserPlugin>('DappBrowser');

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}
