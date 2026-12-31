<p align="center">
  <img src="brand/logo.png" width="128" height="128" alt="CubWallet">
</p>

# CubWallet

<p align="center"><strong>An open-source BitShares wallet as a browser extension.</strong></p>

<p align="center">
  <a href="https://github.com/CubWallet/cubwallet-extension/releases/latest"><img src="https://img.shields.io/github/v/release/CubWallet/cubwallet-extension" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/CubWallet/cubwallet-extension" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="https://cubwallet.github.io/">Website</a> ·
  <a href="https://cubwallet.github.io/trade/">CubWallet Trade</a> ·
  <a href="https://cubwallet.github.io/docs/en/">Developer docs</a> ·
  <a href="https://cubwallet.github.io/test-dapp/">Test dApp</a> ·
  <a href="README.md">中文</a>
</p>

CubWallet lets you manage BitShares accounts in Chrome and Firefox: create or import a wallet, check balances and history, transfer and swap, and connect or sign for web dApps. Private keys stay inside the extension. The companion site [CubWallet Trade](https://cubwallet.github.io/trade/) never touches keys; every transaction is confirmed in the wallet.

This project has not had a third-party security audit. Use small amounts or the testnet first.

## Security

The following is checked against the current source.

- **Vault encryption:** The wallet password is stretched with PBKDF2-HMAC-SHA256 (**600,000** iterations, a random 32-byte salt) to a 256-bit key, then data is encrypted with **AES-256-GCM** (a fresh random 12-byte IV each time). The password itself is never stored. While unlocked, the derived key and the auto-lock deadline are held only in `chrome.storage.session` (memory-only, never written to disk, not readable by content scripts), so the browser recycling the background process does not lock the wallet early; they are cleared on lock, at the deadline, or when the browser quits.
- **Keys never leave the extension:** Signing happens in the extension background (a service worker in Chrome, a background script in Firefox). Pages and dApps cannot read private keys. Exporting a key requires the wallet password again and only displays it inside an extension page.
- **Owner key isolation:** Owner keys live in a separate encrypted blob (their own salt and IV, same PBKDF2 600,000 + AES-GCM). A normal unlock decrypts only the everyday active / memo keys. A dApp cannot use the owner key without explicit consent. When owner authority is required, the wallet shows an extra warning, asks for the wallet password again, and wipes the key from memory after signing.
- **Pre-sign checks:** The transaction `chain_id` must match the selected network. Expiration must be in the future and no more than **one hour** after head-block time (stricter than the usual one-day chain limit). Transactions the wallet builds expire about 10 minutes after head-block time.
- **An approval popup for every dApp request that needs consent:** Connect, transaction sign, sign-and-broadcast, and message sign all open a confirmation window that shows the page origin. There is no silent signing. `bts_chainId` and already-authorized account reads do not prompt. The window leads with a plain-language summary; raw operations, expiration, and `chain_id` sit in expandable details. The wallet deserializes the bytes about to be signed instead of trusting JSON from the dApp. A message signature uses the memo key, is not a transaction, and is never broadcast.
- **High-risk operations:** Permission changes and similar actions show warnings and a permissions diff. You must type the account name to approve; owner operations also require the wallet password.
- **Auto-lock:** The wallet locks after 15 minutes of inactivity by default (1 / 5 / 15 / 30 / 60 / 240 minutes). Using the wallet or a dApp request resets the timer; merely leaving the popup open does not. It locks immediately when the system screen locks.
- **Runtime:** Manifest V3; privileged contexts use LavaMoat and SES lockdown. The extension-page CSP is `default-src 'none'`, `script-src 'self'`, `style-src 'self'`, `img-src 'self' data:`, and `object-src 'none'`. There is no remote code, and the confirmation UI does not fetch a favicon from the dApp origin.
- **No telemetry:** The extension does not send usage or analytics events.
- **Injection:** `window.bitshares` is injected only in top-level `https` frames, plus `http://localhost` and `http://127.0.0.1`. Watch-only accounts can connect but cannot sign.

Please do not open a public issue for vulnerabilities. Report them privately through GitHub as described in [SECURITY.md](SECURITY.md).

## Support scope

| | |
| --- | --- |
| Browsers | Desktop **Chrome 116+** (automated tests run in Chromium) and desktop **Firefox 128+** (separate Firefox package; automated tests run in Firefox). Edge and Brave have not been specifically verified. **Not supported:** phones or tablets. |
| Networks | BitShares **mainnet** and **testnet**, with a `chain_id` check before a node is used. |
| Wallet features | Create / import a wallet (account name + password, or WIF), watch-only accounts, transfers (including encrypted memos), pool swaps, limit orders, lifetime membership, proposals and multisig, account permissions, the swap asset whitelist, history (Elasticsearch, with a node fallback), and a receive QR code. The wallet also includes pool deposit / withdraw, smartcoins, voting, and creating or updating a witness. |
| Trade site | [CubWallet Trade](https://cubwallet.github.io/trade/) for markets, swaps, and orders; signing still happens in the extension. |
| dApp API | Injected `window.bitshares` with `bts_chainId`, `bts_accounts`, `bts_requestAccounts`, `bts_signTransaction`, `bts_signActiveTransaction`, `bts_signAndBroadcast`, and `bts_signMessage` (memo-key message signatures, not transactions). `bts_signActiveTransaction` signs without broadcasting and uses the active authority only. It is rejected only when this wallet, an authorized account, or an account that will sign needs owner authority; owner operations for other accounts are left to those accounts. Docs: [cubwallet.github.io/docs/en](https://cubwallet.github.io/docs/en/). Test page: [cubwallet.github.io/test-dapp](https://cubwallet.github.io/test-dapp/). |

**Not supported yet:** hardware wallets (Ledger, Trezor, and similar), mobile (including Firefox for Android), a Beet compatibility layer, and a phishing-site blocklist.

## Install

### Chrome

1. Download `cubwallet-chrome-<version>.zip` (for example `cubwallet-chrome-0.105.0.zip`) from [Releases](https://github.com/CubWallet/cubwallet-extension/releases/latest) and unzip it (`manifest.json` should be at the zip root). You can verify the zip against `SHA256SUMS` from the same release: put the zip and `SHA256SUMS` in one directory and run `sha256sum -c SHA256SUMS`.
2. Open `chrome://extensions` and enable Developer mode.
3. Click “Load unpacked” and select the unzipped folder.
4. A first-time install opens the create / import wallet page.

The extension ID is fixed by the public key in the manifest: `fcbagonpcgehhmhfflokjjfkdehclfpi`. Upgrading keeps accounts and settings.

### Firefox

Firefox uses a separate package, `cubwallet-firefox-<version>.zip` (for example `cubwallet-firefox-0.105.0.zip`; desktop Firefox 128 or later), with the same wallet features as the Chrome build. The package is not signed by Mozilla and is not listed on addons.mozilla.org (AMO), so regular Firefox can only load it temporarily:

1. Download `cubwallet-firefox-<version>.zip` from [Releases](https://github.com/CubWallet/cubwallet-extension/releases/latest). No need to unzip it. The same `SHA256SUMS` file covers this zip.
2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Click “Load Temporary Add-on…” and select the downloaded `cubwallet-firefox-<version>.zip`.
4. A first-time install opens the create / import wallet page. You can pin CubWallet to the toolbar from the extensions menu.

**Note:** A temporary add-on is removed when Firefox restarts, and **by default its wallet data is deleted with it**. Load it again after each restart. To keep the wallet across reloads, first set these two prefs to `true` in `about:config`, then load the add-on:

- `extensions.webextensions.keepStorageOnUninstall`
- `extensions.webextensions.keepUuidOnUninstall`

Either way, keep your backup phrase or private keys backed up first.

**Permanent install:** Firefox Developer Edition, Nightly, and ESR can install unsigned add-ons permanently: set `xpinstall.signatures.required` to `false` in `about:config`, then in `about:addons` open the gear menu, choose “Install Add-on From File…”, and pick `cubwallet-firefox-<version>.zip`. Regular Firefox does not allow this.

The Firefox add-on ID is `cubwallet@cubwallet.github.io`. Firefox and Chrome do not share wallet data; create or import your accounts again in Firefox.

## Build from source

You need [Node.js 22](https://nodejs.org/) and Chrome 116+ or Firefox 128+.

```bash
npm ci
npm run build      # typecheck + production build (LavaMoat + SES) → dist/
npm run package    # writes release/cubwallet-chrome-<version>.zip (Chrome), release/cubwallet-firefox-<version>.zip (Firefox), and release/SHA256SUMS
```

Then load the `dist/` folder in `chrome://extensions`. The Firefox build comes from the same bundle: `npm run build:firefox` writes `dist-firefox/`; in `about:debugging`, select its `manifest.json` to load it temporarily. Only the manifest differs from the Chrome build (background script, add-on ID, minimum Firefox version); see `scripts/firefox-manifest.mjs`. Useful checks: `npm test` and `npm run typecheck`.

## Contributing

To request an asset on the swap whitelist, see [CONTRIBUTING.md](CONTRIBUTING.md). For code changes, please run `npm test` and `npm run typecheck` before opening a pull request.

## License

[MIT](LICENSE)

See [CHANGELOG.md](CHANGELOG.md) for version history (Chinese).
