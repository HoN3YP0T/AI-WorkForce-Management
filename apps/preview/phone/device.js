// Stands in for the phone-only modules (secure store, fingerprint, location, battery, background work) in the preview.
const store = {};
const granted = { granted: true, status: 'granted', canAskAgain: true, expires: 'never' };
module.exports = {
  __esModule: true,
  getItemAsync: async (k) => store[k] ?? null, setItemAsync: async (k, v) => { store[k] = v; }, deleteItemAsync: async (k) => { delete store[k]; },
  hasHardwareAsync: async () => false, isEnrolledAsync: async () => false, authenticateAsync: async () => ({ success: true }),
  startActivityAsync: async () => ({}),
  defineTask: () => {}, isTaskRegisteredAsync: async () => false, isTaskDefined: () => false, isAvailableAsync: async () => false, unregisterTaskAsync: async () => {},
  registerTaskAsync: async () => {}, getStatusAsync: async () => 0, BackgroundTaskResult: { Success: 1, Failed: 2 }, BackgroundTaskStatus: { Available: 2, Restricted: 1 },
  getBatteryLevelAsync: async () => 0.8,
  Accuracy: { Highest: 5, High: 4, Balanced: 3, BestForNavigation: 6 }, PermissionStatus: { GRANTED: 'granted' },
  getForegroundPermissionsAsync: async () => granted, requestForegroundPermissionsAsync: async () => granted,
  hasServicesEnabledAsync: async () => true, hasStartedLocationUpdatesAsync: async () => true, startLocationUpdatesAsync: async () => {}, stopLocationUpdatesAsync: async () => {},
  // The person stands at the door of the hotel of their shift, so clocking in can be tried.
  getCurrentPositionAsync: async () => {
    const at = await window.preview.place();
    return { coords: { latitude: at.lat, longitude: at.lng, accuracy: 10 }, timestamp: Date.now(), mocked: false };
  },
  enableNetworkProviderAsync: async () => {},
};
