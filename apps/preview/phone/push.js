// Stands in for expo-notifications: the page around the phone draws the alert the way Android does, and tells the app
// when one comes in or is pressed. Which phone rings and what it says is decided by the real rules (push_claim).
const { Alert } = require('./native');
const box = window.preview.push;   // made in src/boot.ts
const on = (set) => (fn) => { set.add(fn); return { remove: () => set.delete(fn) }; };
// Phones here have alerts allowed. window.askForAlerts makes a phone that was not asked yet, to try the question.
let allowed = !window.askForAlerts, asked = allowed;
const now = () => ({ granted: allowed, status: allowed ? 'granted' : asked ? 'denied' : 'undetermined', canAskAgain: true, expires: 'never' });
module.exports = {
  __esModule: true,
  AndroidImportance: { DEFAULT: 5, HIGH: 6, MAX: 7 }, AndroidNotificationVisibility: { PUBLIC: 1, PRIVATE: 2, SECRET: 3 },
  setNotificationHandler: () => {}, setNotificationChannelAsync: async () => null,
  getPermissionsAsync: async () => now(),
  requestPermissionsAsync: () => new Promise((ok) => {
    const end = (yes) => () => { allowed = yes; asked = true; ok(now()); };
    Alert.alert('Allow this app to send you alerts?', '', [{ text: 'Don’t allow', style: 'cancel', onPress: end(false) }, { text: 'Allow', onPress: end(true) }]);
  }),
  getDevicePushTokenAsync: async () => ({ type: 'android', data: box.token }), unregisterForNotificationsAsync: async () => {},
  addPushTokenListener: () => ({ remove() {} }),
  addNotificationReceivedListener: on(box.received), addNotificationResponseReceivedListener: on(box.pressed),
  getLastNotificationResponse: () => null, clearLastNotificationResponse: () => {}, dismissAllNotificationsAsync: async () => { box.clear(); },
};
