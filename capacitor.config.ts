import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.shipfu.app',
  appName: 'Shipfu',
  webDir: 'dist',
  backgroundColor: '#0b1020',
  loggingBehavior: 'none',
  android: {
    allowMixedContent: false,
  },
  plugins: {
    CapacitorSQLite: {
      androidIsEncryption: false,
    },
  },
};

export default config;
