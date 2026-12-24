import type { ExpoConfig } from 'expo/config';

// Admin app for the owner and managers. Android only for now. Separate from MyWorkforce.
const config: ExpoConfig = {
  name: 'Workforce Ops',
  slug: 'workforce-ops',
  scheme: 'workforceops',
  version: '0.13.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'light',
  platforms: ['android'],
  android: {
    package: 'app.workforce.office',
    versionCode: 22,
    adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: '#D6F24A' },
    permissions: ['USE_BIOMETRIC', 'USE_FINGERPRINT', 'REQUEST_INSTALL_PACKAGES'],
    blockedPermissions: ['android.permission.RECORD_AUDIO'],
  },
  plugins: ['expo-router', 'expo-secure-store', ['expo-local-authentication', { faceIDPermission: false }], 'expo-font'],
  experiments: { typedRoutes: false },
};

export default config;
