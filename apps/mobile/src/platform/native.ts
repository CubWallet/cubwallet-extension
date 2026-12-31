import { Capacitor, registerPlugin } from '@capacitor/core';
import { LocalStorageStore } from '../core/memory-store';
import type { KeyValueStore } from '../core/types';

interface SecureStorePlugin {
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
}

interface BiometricPlugin {
  isAvailable(): Promise<{ available: boolean }>;
  enable(options: { secret: string }): Promise<void>;
  disable(): Promise<void>;
  unlock(): Promise<{ secret: string }>;
}

interface DappBrowserPlugin {
  open(options: { url: string; tabId: string }): Promise<void>;
  show(options: { tabId: string }): Promise<void>;
  hide(): Promise<void>;
  close(options: { tabId: string }): Promise<void>;
  navigate(options: { tabId: string; url: string }): Promise<void>;
  goBack(options: { tabId: string }): Promise<void>;
  goForward(options: { tabId: string }): Promise<void>;
  reload(options: { tabId: string }): Promise<void>;
  reply(options: { id: number; result?: unknown; error?: string }): Promise<void>;
  addListener(event: 'dappRequest' | 'nav', cb: (ev: any) => void): Promise<{ remove: () => void }>;
}

const SecureStore = registerPlugin<SecureStorePlugin>('SecureStore');
const Biometric = registerPlugin<BiometricPlugin>('BiometricAuth');
export const DappBrowser = registerPlugin<DappBrowserPlugin>('DappBrowser');

export function isNative(): boolean {
  return Capacitor.isNativePlatform();
}

export class NativeSecureStore implements KeyValueStore {
  async get(key: string): Promise<string | null> {
    const r = await SecureStore.get({ key });
    return r.value ?? null;
  }
  async set(key: string, value: string): Promise<void> {
    await SecureStore.set({ key, value });
  }
  async remove(key: string): Promise<void> {
    await SecureStore.remove({ key });
  }
}

export async function createPersistentStore(): Promise<KeyValueStore> {
  if (isNative()) {
    try {
      const probe = new NativeSecureStore();
      await probe.get('__probe__');
      return probe;
    } catch {
      return new LocalStorageStore();
    }
  }
  return new LocalStorageStore();
}

export async function biometricAvailable(): Promise<boolean> {
  if (!isNative()) return false;
  try {
    return (await Biometric.isAvailable()).available;
  } catch {
    return false;
  }
}

export async function enableBiometric(secret: string): Promise<void> {
  await Biometric.enable({ secret });
}

export async function disableBiometric(): Promise<void> {
  try { await Biometric.disable(); } catch { /* web preview */ }
}

export async function unlockBiometric(): Promise<string> {
  return (await Biometric.unlock()).secret;
}

export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const el = document.createElement('textarea');
    el.value = text;
    document.body.appendChild(el);
    el.select();
    document.execCommand('copy');
    el.remove();
  }
}
