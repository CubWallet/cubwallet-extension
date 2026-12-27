import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App as CapApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { mountApproval } from '../../../src/ui/approval';
import { DAPP_SHORTCUTS, normalizeDappUrl, originOfUrl } from './dapp-url';
import { dappPokeScript, dappProviderScript } from './dapp-provider';
import { createDappBridge } from './dapp-bridge';
import type { AndroidHostController } from './host';
import { DappBrowser, isNativeApp } from './native';

function langIsEn() {
  return document.documentElement.lang === 'en';
}

function Shell({ host }: { host: AndroidHostController }) {
  const [dappOpen, setDappOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [pageUrl, setPageUrl] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [approval, setApproval] = useState<{ id: string; windowId: number } | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const approvalRoot = useRef<HTMLDivElement>(null);
  const pageUrlRef = useRef<string | null>(null);
  pageUrlRef.current = pageUrl;

  const bridge = useMemo(() => createDappBridge({
    deliver: async (payload) => {
      const js = `window.__cubwalletDeliver && window.__cubwalletDeliver(${JSON.stringify(payload)})`;
      if (isNativeApp()) await DappBrowser.evaluate({ js });
    },
  }), []);

  const layoutNative = useCallback(async () => {
    if (!isNativeApp() || !frameRef.current) return;
    const rect = frameRef.current.getBoundingClientRect();
    await DappBrowser.setFrame({ top: Math.round(rect.top), bottom: Math.round(window.innerHeight - rect.bottom) });
  }, []);

  const openUrl = useCallback(async (raw: string) => {
    const url = normalizeDappUrl(raw);
    if (!url) {
      setHint(langIsEn() ? 'Enter an https URL' : '请输入 https 地址');
      return;
    }
    setHint(null);
    setDappOpen(true);
    setUrlInput(url);
    setPageUrl(url);
    host.setDappState({ open: true, url, origin: originOfUrl(url) });
    bridge.setPage(url);
    if (!isNativeApp()) {
      setHint(langIsEn() ? 'The in-app browser runs inside the Android app.' : '内置浏览器需在 Android App 中使用。');
      return;
    }
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    const rect = frameRef.current?.getBoundingClientRect();
    await DappBrowser.open({
      url,
      top: rect ? Math.round(rect.top) : 96,
      bottom: rect ? Math.round(window.innerHeight - rect.bottom) : 0,
    });
    await DappBrowser.evaluate({ js: dappProviderScript() });
  }, [bridge, host]);

  const closeDapp = useCallback(async () => {
    setDappOpen(false);
    host.setDappState({ open: false });
    bridge.disconnect();
    if (isNativeApp()) await DappBrowser.close();
  }, [bridge, host]);

  useEffect(() => {
    host.bindUi({
      openApproval: (id, windowId) => {
        (globalThis as { __CUB_APPROVAL_ID__?: string }).__CUB_APPROVAL_ID__ = id;
        document.body.classList.add('approval');
        setApproval({ id, windowId });
        if (isNativeApp()) void DappBrowser.setVisible({ visible: false });
      },
      closeApproval: () => {
        delete (globalThis as { __CUB_APPROVAL_ID__?: string }).__CUB_APPROVAL_ID__;
        document.body.classList.remove('approval');
        setApproval(null);
        if (isNativeApp() && host.dappState().open) void DappBrowser.setVisible({ visible: true });
      },
      openUrl: (url) => { void openUrl(url); },
      navigateWallet: (hash) => {
        const next = hash || '';
        if (location.hash !== next) location.hash = next;
        void chrome.runtime.sendMessage({ type: 'cw:navigate', hash: next, refresh: true });
      },
      pokeDapp: () => {
        bridge.poke();
        if (isNativeApp()) void DappBrowser.evaluate({ js: dappPokeScript() });
      },
    });
  }, [bridge, host, openUrl]);

  useEffect(() => {
    if (!approval || !approvalRoot.current) return;
    const reactRoot = mountApproval(approvalRoot.current);
    const onClosed = () => {
      host.notifyApprovalClosed(approval.windowId);
      host.closeApproval(approval.windowId);
    };
    window.addEventListener('cw:approval-closed', onClosed);
    return () => {
      window.removeEventListener('cw:approval-closed', onClosed);
      reactRoot.unmount();
    };
  }, [approval, host]);

  useEffect(() => {
    if (!isNativeApp()) return;
    let removed = false;
    const handles: { remove: () => void }[] = [];
    void (async () => {
      await DappBrowser.prepare({ providerJs: dappProviderScript() });
      handles.push(await DappBrowser.addListener('page', (ev) => {
        if (removed) return;
        setPageUrl(ev.url);
        setUrlInput(ev.url);
        host.setDappState({ url: ev.url, origin: originOfUrl(ev.url), open: true });
        bridge.setPage(ev.url);
        void DappBrowser.evaluate({ js: dappProviderScript() });
      }));
      handles.push(await DappBrowser.addListener('request', (ev) => {
        let payload: unknown = ev.payload;
        try { payload = JSON.parse(ev.payload); } catch { /* keep string */ }
        bridge.handleRequest(payload, ev.url || pageUrlRef.current || '');
      }));
      handles.push(await DappBrowser.addListener('closed', () => {
        setDappOpen(false);
        host.setDappState({ open: false, url: null, origin: null });
        bridge.disconnect();
      }));
    })();
    return () => {
      removed = true;
      for (const h of handles) h.remove();
    };
  }, [bridge, host]);

  useEffect(() => {
    if (!dappOpen) return;
    void layoutNative();
    const onResize = () => { void layoutNative(); };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [dappOpen, layoutNative, approval]);

  useEffect(() => {
    if (!isNativeApp()) return;
    void StatusBar.setStyle({ style: Style.Default }).catch(() => undefined);
    const sub = CapApp.addListener('backButton', ({ canGoBack }) => {
      void (async () => {
        if (approval) return;
        if (dappOpen) {
          const r = await DappBrowser.goBack();
          if (!r.wentBack) await closeDapp();
          return;
        }
        if (canGoBack) window.history.back();
        else void CapApp.exitApp();
      })();
    });
    return () => { void sub.then((h) => h.remove()); };
  }, [approval, closeDapp, dappOpen]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void chrome.runtime.sendMessage({ type: 'ping' }).catch(() => undefined);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const t = (zh: string, en: string) => (langIsEn() ? en : zh);

  return (
    <>
      {!dappOpen && !approval ? (
        <button type="button" className="android-dapp-fab" data-testid="android-dapp-fab" onClick={() => { setDappOpen(true); host.setDappState({ open: true }); }}>
          {t('DApp', 'DApp')}
        </button>
      ) : null}

      {dappOpen && !approval ? (
        <div className="android-dapp" data-testid="android-dapp">
          <div className="android-dapp-bar">
            <button type="button" onClick={() => void closeDapp()}>{t('关闭', 'Close')}</button>
            <button type="button" onClick={() => { if (isNativeApp()) void DappBrowser.goBack(); }}>{t('后退', 'Back')}</button>
            <input
              data-testid="android-dapp-url"
              value={urlInput}
              placeholder={t('输入网址', 'Enter URL')}
              onChange={(e) => setUrlInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void openUrl(urlInput); }}
            />
            <button type="button" data-testid="android-dapp-go" onClick={() => void openUrl(urlInput)}>{t('前往', 'Go')}</button>
          </div>
          <div className="android-dapp-shortcuts">
            {DAPP_SHORTCUTS.map((s) => (
              <button type="button" key={s.url} data-testid={'android-shortcut-' + s.url} onClick={() => void openUrl(s.url)}>
                {langIsEn() ? s.titleEn : s.title}
              </button>
            ))}
          </div>
          {hint ? <div className="android-dapp-hint">{hint}</div> : null}
          <div className="android-dapp-frame" ref={frameRef} />
        </div>
      ) : null}

      {approval ? (
        <div className="android-approval" data-testid="android-approval">
          <div id="approval-root" ref={approvalRoot} />
        </div>
      ) : null}
    </>
  );
}

export function mountAndroidShell(host: AndroidHostController) {
  const el = document.getElementById('android-shell');
  if (!el) return;
  createRoot(el).render(<Shell host={host} />);
}
