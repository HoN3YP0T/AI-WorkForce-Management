import type { ExpoConfig } from 'expo/config';

// Employee app. Android only for now. Separate name, icon and package ID from Workforce Ops.
const config: ExpoConfig = {
  name: 'MyWorkforce',
  slug: 'myworkforce',
  scheme: 'myworkforce',
  version: '0.13.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'light',
  platforms: ['android'],
  android: {
    package: 'app.workforce.staff',
    versionCode: 22,
    adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: '#0B3B36' },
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
    ['expo-location', {
      locationWhenInUsePermission: 'MyWorkforce checks your location when you clock in and out, and shares it with the office while you are clocked in.',
      isAndroidBackgroundLocationEnabled: false, isAndroidForegroundServiceEnabled: true,
    }],
    ['expo-camera', { cameraPermission: 'MyWorkforce takes a selfie when you clock in or out.', recordAudioAndroid: false }],
  ],
  experiments: { typedRoutes: false },
};

export default config;
