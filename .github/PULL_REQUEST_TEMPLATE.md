## What does this change? (CubWallet · 小熊钱包)

<!-- Short description. -->

## Asset listing (only for changes to assets/whitelist.json)

- Asset id (1.3.x):
- Symbol:
- Network: mainnet / testnet
- Issuer account:
- Website:
- Logo: `assets/logos/<symbol-lowercase>.png` (square PNG, ≤ 256×256, ≤ 64 KB, no SVG)
- Reason (backing, operator, pools / markets):

Checklist:

- [ ] `npx vite-node scripts/validate-whitelist.ts -- --chain` passes
- [ ] `npx vite-node scripts/rank-assets.ts -- --write` was run so `rank`, `tvl_bts` and `volume_7d_bts` are current
- [ ] The logo is the project's own logo (or `logo_placeholder: true` with a generated letter avatar)
