import type { ExpoConfig } from 'expo/config';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// The free Firebase file for this app. Without it everything works the same, but alerts show only inside the app (docs/SETUP.md, Push alerts).
const services = process.env.GOOGLE_SERVICES_STAFF || './google-services.json';
const push = existsSync(resolve(__dirname, services));

// Employee app. Android only for now. Separate name, icon and package ID from Workforce Ops.
const config: ExpoConfig = {
  name: 'MyWorkforce',
  slug: 'myworkforce',
  scheme: 'myworkforce',
  version: '0.14.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'light',
  platforms: ['android'],
  android: {
    package: 'app.workforce.staff',
    ...(push ? { googleServicesFile: services } : {}),
    versionCode: 23,
    adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: '#0B1550' },
    // Location at clock in and out, and from clock-in to clock-out through a foreground service with a notification
    // ("Shift tracking on"). The service needs only the "while using the app" permission, so the
    // "Allow all the time" background permission stays blocked. Camera for the selfie.
    permissions: ['USE_BIOMETRIC', 'USE_FINGERPRINT', 'REQUEST_INSTALL_PACKAGES', 'ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'CAMERA',
      'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_LOCATION', 'POST_NOTIFICATIONS'],
    blockedPermissions: ['android.permission.RECORD_AUDIO', 'android.permission.ACCESS_BACKGROUND_LOCATION'],
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    ['expo-local-authentication', { faceIDPermission: false }],
    'expo-font',
    ['expo-notifications', { icon: './assets/alert-icon.png', color: '#1746FF', defaultChannel: 'messages' }],
    ['expo-location', {
      locationWhenInUsePermission: 'MyWorkforce checks your location when you clock in and out, and shares it with the office while you are clocked in.',
      isAndroidBackgroundLocationEnabled: false, isAndroidForegroundServiceEnabled: true,
    }],
    ['expo-camera', { cameraPermission: 'MyWorkforce takes a selfie when you clock in or out.', recordAudioAndroid: false }],
  ],
  extra: { push },
  experiments: { typedRoutes: false },
};

export default config;
