import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.cubwallet.android',
  appName: 'CubWallet',
  webDir: 'dist',
  android: {
    path: 'android',
    allowMixedContent: true,
  },
  server: {
    androidScheme: 'https',
  },
};

export default config;
