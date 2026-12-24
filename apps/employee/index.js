// App start. The shift-tracking tasks are defined first, so Android can wake the app in the background
// with new location points (lib/tracking.ts). Then the normal screens (Expo Router).
import './lib/tracking';
import 'expo-router/entry';
