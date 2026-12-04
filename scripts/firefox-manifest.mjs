// Derives the Firefox manifest from the Chrome manifest (static/manifest.json stays the single source).
// Firefox differences:
//  - background: Firefox runs MV3 backgrounds as event pages (background.scripts); background.service_worker
//    is rejected ("currently disabled"). The same background.js bundle runs in both.
//  - browser_specific_settings.gecko: a fixed add-on ID so storage (the encrypted vault) is keyed to a
//    stable extension, plus the minimum Firefox version (128: MAIN-world content scripts for the dApp provider).
//  - Chrome-only keys removed: "key" (Chrome extension-ID pin) and "minimum_chrome_version".

export const FIREFOX_ADDON_ID = 'cubwallet@cubwallet.github.io';
export const FIREFOX_MIN_VERSION = '128.0';

/** @param {Record<string, any>} chrome parsed Chrome manifest */
export function toFirefoxManifest(chrome) {
  const m = structuredClone(chrome);
  delete m.key;
  delete m.minimum_chrome_version;
  const worker = m.background?.service_worker;
  if (!worker) throw new Error('Chrome manifest has no background.service_worker');
  m.background = { scripts: [worker] };
  m.browser_specific_settings = {
    gecko: {
      id: FIREFOX_ADDON_ID,
      strict_min_version: FIREFOX_MIN_VERSION,
      // The wallet sends nothing to the developer; network traffic goes only to the BitShares nodes the user picks.
      data_collection_permissions: { required: ['none'] },
    },
  };
  return m;
}
