/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_P2P_API_BASE?: string;
  readonly VITE_P2P_NODE?: string;
  readonly VITE_P2P_ARBITER?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
