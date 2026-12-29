import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../lib/i18n';
import { Icon, WALLET_URL } from './ui';

export const INSTALL_RELEASES_URL = `${WALLET_URL}/latest`;

/** Install-guide copy used by the dialog and by unit tests. */
export const INSTALL_GUIDE = {
  title: ['安装小熊钱包', 'Install CubWallet'] as const,
  desktopOnly: ['目前仅支持桌面版 Chrome 和 Firefox。', 'Currently only desktop Chrome and Firefox are supported.'] as const,
  chromeTitle: ['Chrome 安装步骤', 'Chrome installation'] as const,
  chromeSteps: [
    ['下载 cubwallet-chrome-*.zip', 'Download cubwallet-chrome-*.zip'],
    ['解压该压缩包', 'Unzip the archive'],
    ['打开 chrome://extensions,开启「开发者模式」', 'Open chrome://extensions and turn on Developer mode'],
    ['点击「加载已解压的扩展程序」,选择解压后的目录', 'Click “Load unpacked” and select the unzipped folder'],
  ] as const,
  firefoxTitle: ['Firefox 安装步骤', 'Firefox installation'] as const,
  firefoxSteps: [
    ['下载 cubwallet-firefox-*.zip', 'Download cubwallet-firefox-*.zip'],
    ['打开 about:debugging#/runtime/this-firefox', 'Open about:debugging#/runtime/this-firefox'],
    ['点击「临时载入附加组件」,选择该 zip 文件', 'Click “Load Temporary Add-on” and select the zip'],
  ] as const,
  openReleases: ['打开 GitHub Releases 最新版', 'Open the latest GitHub Releases'] as const,
  close: ['关闭', 'Close'] as const,
};

export function InstallGuideDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const dialog = (
    <div className="modal-veil" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} data-testid="install-guide">
      <div className="modal panel install-modal" role="dialog" aria-modal="true" aria-labelledby="install-guide-title">
        <header className="panel-head">
          <h3 id="install-guide-title">{t(...INSTALL_GUIDE.title)}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t(...INSTALL_GUIDE.close)} data-testid="install-guide-close">
            <Icon name="close" />
          </button>
        </header>
        <div className="form install-guide-body">
          <p className="warn-box small" data-testid="install-desktop-only">{t(...INSTALL_GUIDE.desktopOnly)}</p>
          <section data-testid="install-chrome">
            <h4>{t(...INSTALL_GUIDE.chromeTitle)}</h4>
            <ol>
              {INSTALL_GUIDE.chromeSteps.map((step) => <li key={step[0]}>{t(step[0], step[1])}</li>)}
            </ol>
          </section>
          <section data-testid="install-firefox">
            <h4>{t(...INSTALL_GUIDE.firefoxTitle)}</h4>
            <ol>
              {INSTALL_GUIDE.firefoxSteps.map((step) => <li key={step[0]}>{t(step[0], step[1])}</li>)}
            </ol>
          </section>
          <div className="install-guide-actions">
            <a className="cta buy" href={INSTALL_RELEASES_URL} target="_blank" rel="noreferrer" data-testid="install-open-releases">
              {t(...INSTALL_GUIDE.openReleases)}
            </a>
            <button type="button" className="btn" onClick={onClose} data-testid="install-guide-dismiss">{t(...INSTALL_GUIDE.close)}</button>
          </div>
        </div>
      </div>
    </div>
  );
  return typeof document === 'undefined' ? dialog : createPortal(dialog, document.body);
}
