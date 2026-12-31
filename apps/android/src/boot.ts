/** 先安装 chrome 适配层，再启动现有钱包后台与界面。 */
import { installChromePolyfill } from './chrome-polyfill';
import { createAndroidHost } from './host';
import { mountAndroidShell } from './shell';

const VERSION = '0.79.0';

async function main() {
  document.body.classList.add('full', 'android');
  const host = createAndroidHost(VERSION);
  await installChromePolyfill({ host, persistLocal: true });
  await import('../../../src/background/index');
  (globalThis as { __CUB_FIRE_RUNTIME_START__?: () => void }).__CUB_FIRE_RUNTIME_START__?.();
  await import('../../../src/ui/popup');
  mountAndroidShell(host);
}

void main().catch((err) => {
  const root = document.getElementById('root');
  if (root) root.textContent = (err as Error)?.message || String(err);
});
