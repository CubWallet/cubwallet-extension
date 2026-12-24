import { downloadText } from './activity';
export {
  GRID_CATALOG, buildStorageRemove, buildStorageStore, groupByCatalog, loadAccountStorage, type StorageRecord,
} from './custom-storage';

export function downloadJson(filename: string, value: unknown) {
  downloadText(filename, `${JSON.stringify(value, null, 2)}\n`, 'application/json;charset=utf-8');
}
