import type { ExpoConfig } from 'expo/config';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// The free Firebase file for this app. Without it everything works the same, but alerts show only inside the app (docs/SETUP.md, Push alerts).
const services = process.env.GOOGLE_SERVICES_OFFICE || './google-services.json';
const push = existsSync(resolve(__dirname, services));

// Admin app for the owner and managers. Android only for now. Separate from MyWorkforce.
const config: ExpoConfig = {
  name: 'Workforce Ops',
  slug: 'workforce-ops',
  scheme: 'workforceops',
  version: '0.14.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'light',
  platforms: ['android'],
  android: {
    package: 'app.workforce.office',
    ...(push ? { googleServicesFile: services } : {}),
    versionCode: 23,
    adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: '#1746FF' },
    permissions: ['USE_BIOMETRIC', 'USE_FINGERPRINT', 'REQUEST_INSTALL_PACKAGES', 'POST_NOTIFICATIONS'],
    blockedPermissions: ['android.permission.RECORD_AUDIO'],
  },
  plugins: ['expo-router', 'expo-secure-store', ['expo-local-authentication', { faceIDPermission: false }], 'expo-font',
    ['expo-notifications', { icon: './assets/alert-icon.png', color: '#1746FF', defaultChannel: 'messages' }]],
  extra: { push },
  experiments: { typedRoutes: false },
};

export default config;
