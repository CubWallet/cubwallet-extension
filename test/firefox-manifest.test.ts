import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
// @ts-ignore plain ESM build script, no type declarations
import { toFirefoxManifest, FIREFOX_ADDON_ID, FIREFOX_MIN_VERSION } from '../scripts/firefox-manifest.mjs';

const root = join(__dirname, '..');
const chrome = JSON.parse(readFileSync(join(root, 'static/manifest.json'), 'utf8'));
const ff = toFirefoxManifest(chrome);

describe('Firefox manifest (derived from static/manifest.json)', () => {
  it('leaves the Chrome manifest untouched (extension ID key + service worker)', () => {
    const again = JSON.parse(readFileSync(join(root, 'static/manifest.json'), 'utf8'));
    expect(chrome).toEqual(again);
    expect(typeof chrome.key).toBe('string');
    expect(chrome.key.length).toBeGreaterThan(100);
    expect(chrome.background).toEqual({ service_worker: 'background.js' });
  });

  it('uses an event-page background script instead of a service worker', () => {
    expect(ff.background).toEqual({ scripts: ['background.js'] });
  });

  it('pins a gecko add-on ID and minimum Firefox version, declares no data collection', () => {
    expect(ff.browser_specific_settings.gecko.id).toBe(FIREFOX_ADDON_ID);
    expect(FIREFOX_ADDON_ID).toMatch(/^[a-z0-9.-]+@[a-z0-9.-]+$/);
    expect(ff.browser_specific_settings.gecko.strict_min_version).toBe(FIREFOX_MIN_VERSION);
    expect(Number.parseFloat(FIREFOX_MIN_VERSION)).toBeGreaterThanOrEqual(128); // MAIN-world content scripts
    expect(ff.browser_specific_settings.gecko.data_collection_permissions).toEqual({ required: ['none'] });
  });

  it('drops Chrome-only keys', () => {
    expect(ff.key).toBeUndefined();
    expect(ff.minimum_chrome_version).toBeUndefined();
  });

  it('keeps everything else identical (version, permissions, content scripts, CSP, popup)', () => {
    const strip = (m: Record<string, unknown>) => {
      const { key, minimum_chrome_version, background, browser_specific_settings, ...rest } = m;
      return rest;
    };
    expect(strip(ff)).toEqual(strip(chrome));
    expect(ff.version).toBe(chrome.version);
    expect(ff.content_scripts.some((c: { world?: string }) => c.world === 'MAIN')).toBe(true);
  });

  it('allows LAN ws:// in both Chrome and Firefox extension page CSP', () => {
    const chromeCsp = String(chrome.content_security_policy.extension_pages);
    const ffCsp = String(ff.content_security_policy.extension_pages);
    expect(chromeCsp).toMatch(/connect-src[^;]*\bws:/);
    expect(ffCsp).toMatch(/connect-src[^;]*\bws:/);
    expect(chromeCsp).toContain('wss:');
    expect(ffCsp).toBe(chromeCsp);
    expect(chrome.permissions).toEqual(['storage', 'alarms', 'idle', 'notifications']);
    expect(chrome.host_permissions).toEqual(['http://34.182.28.26/*']);
  });
});
