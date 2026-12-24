/** Localhost-only mock positions for manage-page preview screenshots. Never signs. */
import { normalizeGridConfig, type GridConfig, type GridPosition, type LiveGridOrder } from './grid-v3';

export const GRID_PREVIEW_ACCOUNT = 'committee-account';
export const GRID_PREVIEW_PRICE = '0.039';

export function isGridNftPreview(): boolean {
  if (typeof location === 'undefined') return false;
  const host = location.hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') return false;
  const search = new URLSearchParams(location.search);
  const hash = location.hash.replace(/^#\/?/, '');
  const hashQuery = new URLSearchParams(hash.split('?')[1] ?? '');
  return search.get('preview') === 'grid-nft' || hashQuery.get('preview') === 'grid-nft';
}

function config(partial: Partial<GridConfig> & Pick<GridConfig, 'id' | 'seq' | 'min_price' | 'max_price' | 'mark_base' | 'da' | 'db' | 'wa' | 'wb'>): GridConfig {
  return normalizeGridConfig({
    v: 1,
    app: 'cubwallet',
    kind: 'grid',
    base: '1.3.0',
    quote: '1.3.113',
    price_precision: 12,
    price_unit: 'quote_per_base',
    grid_n: 8,
    quote_per_grid: '250000',
    created: partial.seq === 2 ? 1766410000 : 1766400000,
    upd: 1766500000,
    aa: partial.da,
    ab: partial.db,
    sb: 86,
    adj: [[1766500000, 1, '200000000', '50000']],
    ...partial,
  }).config;
}

export function previewGridPositions(): { positions: GridPosition[]; orders: LiveGridOrder[]; balances: Record<string, string>; price: string; lastSeq: number; accountName: string } {
  const inRange = config({
    id: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    seq: 1,
    min_price: '31200000000',
    max_price: '46800000000',
    mark_base: 4200000000,
    da: '200000000',
    db: '900000',
    wa: '20000000',
    wb: '100000',
  });
  const outRange = config({
    id: '90f8e7d6c5b4a39281706f5e4d3c2b1a',
    seq: 2,
    min_price: '45000000000',
    max_price: '60000000000',
    mark_base: 4200000008,
    da: '900000000',
    db: '0',
    wa: '0',
    wb: '0',
    grid_n: 6,
    sb: 72,
    adj: [],
  });
  const orders: LiveGridOrder[] = [
    { id: '1.7.91001', mark: 4200000000, sellAsset: '1.3.113', sellAmount: '250000', receiveAsset: '1.3.0', receiveAmount: '80128205' },
    { id: '1.7.91002', mark: 4200000001, sellAsset: '1.3.113', sellAmount: '250000', receiveAsset: '1.3.0', receiveAmount: '75187969' },
    { id: '1.7.91003', mark: 4200000002, sellAsset: '1.3.113', sellAmount: '250000', receiveAsset: '1.3.0', receiveAmount: '70821529' },
    { id: '1.7.91004', mark: 4200000005, sellAsset: '1.3.0', sellAmount: '62000000', receiveAsset: '1.3.113', receiveAmount: '254200' },
    { id: '1.7.91005', mark: 4200000006, sellAsset: '1.3.0', sellAmount: '59000000', receiveAsset: '1.3.113', receiveAmount: '253700' },
    { id: '1.7.91006', mark: 4200000007, sellAsset: '1.3.0', sellAmount: '56000000', receiveAsset: '1.3.113', receiveAmount: '252000' },
    { id: '1.7.92001', mark: 4200000008, sellAsset: '1.3.0', sellAmount: '150000000', receiveAsset: '1.3.113', receiveAmount: '675000' },
    { id: '1.7.92002', mark: 4200000009, sellAsset: '1.3.0', sellAmount: '148000000', receiveAsset: '1.3.113', receiveAmount: '688200' },
    { id: '1.7.92003', mark: 4200000010, sellAsset: '1.3.0', sellAmount: '146000000', receiveAsset: '1.3.113', receiveAmount: '700800' },
    { id: '1.7.92004', mark: 4200000011, sellAsset: '1.3.0', sellAmount: '144000000', receiveAsset: '1.3.113', receiveAmount: '712800' },
    { id: '1.7.92005', mark: 4200000012, sellAsset: '1.3.0', sellAmount: '142000000', receiveAsset: '1.3.113', receiveAmount: '724200' },
    { id: '1.7.92006', mark: 4200000013, sellAsset: '1.3.0', sellAmount: '140000000', receiveAsset: '1.3.113', receiveAmount: '735000' },
  ];
  return {
    positions: [normalizeGridConfig(inRange), normalizeGridConfig(outRange)],
    orders,
    balances: { '1.3.0': '2500000000', '1.3.113': '8000000' },
    price: GRID_PREVIEW_PRICE,
    lastSeq: 2,
    accountName: GRID_PREVIEW_ACCOUNT,
  };
}
