/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SAFE_QUEUE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
