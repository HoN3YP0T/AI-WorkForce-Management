import { dropPushToken, markNotificationsRead, savePushToken } from '@workforce/api';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { ALERT_CHANNELS, alertScreen, type Alert, type AlertApp } from '@workforce/validation';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Linking, Platform, View } from 'react-native';
import { SmallButton } from './parts';
import { supabase } from './supabase';
import { Card, ListRow, T } from './ui';

// Alerts on the phone, also when the app is closed. They come straight from Firebase (free); the text and the
// phone's address go to nobody else. Sent by supabase/functions/push.

/** none: this copy of the app was made without Firebase. ask: the person has not been asked. off: switched off in the phone's settings. */
export type PushState = 'unknown' | 'none' | 'ask' | 'off' | 'on' | 'failed';

let state: PushState = 'unknown';
let app: AlertApp = 'employee';
let token: string | null = null;
const listeners = new Set<() => void>();
const set = (s: PushState) => { if (s !== state) { state = s; listeners.forEach((f) => f()); } };
export const usePush = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => state);

/** With the app open the alert shows on top, the same as with the app closed. */
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

async function keep(t: string) {
  token = t;
  await savePushToken(supabase(), app, t, `${Platform.OS} ${Platform.Version}`);
}

/** Looks at what the phone allows, and tells the server this phone's address when alerts are allowed. */
async function refresh() {
  if (state === 'none') return;
  try {
    const p = await Notifications.getPermissionsAsync();
    if (!p.granted) return set(p.status === 'undetermined' || p.canAskAgain ? 'ask' : 'off');
    const got = await Notifications.getDevicePushTokenAsync();
    await keep(String(got.data));
    set('on');
  } catch (e) {
    console.warn('Alerts on this phone:', e instanceof Error ? e.message : e);
    set('failed');
  }
}

/** Asks Android to allow alerts, or opens the phone's settings when Android does not ask any more. */
export async function turnOnAlerts() {
  if (state === 'off') { await Linking.openSettings(); return; }
  if (state === 'ask') await Notifications.requestPermissionsAsync();
  await refresh();
}

/** Before signing out: this phone must not ring for this person any more. */
export async function forgetPhone() {
  const t = token;
  token = null;
  if (!t) return;
  const slow = new Promise<never>((_, no) => setTimeout(() => no(new Error('No answer')), 4000));
  // Without internet the server cannot be told, so the phone gives up its address instead.
  await Promise.race([dropPushToken(supabase(), t), slow]).catch(() => Notifications.unregisterForNotificationsAsync().catch(() => {}));
  await clearPhoneAlerts();
}

function read(n: Notifications.Notification): (Alert & { id?: string }) | null {
  const d = n.request.content.data as { id?: string; kind?: string; title?: string; payload?: Record<string, unknown> } | null;
  return d?.kind ? { id: d.id, kind: d.kind, title: d.title, payload: d.payload } : null;
}

/** Put this once among the signed-in screens: it keeps the phone's address up to date and opens the right screen when an alert is pressed. */
export function PushAlerts({ forApp, ready }: { forApp: AlertApp; ready: boolean }) {
  const opened = useRef<string | null>(null);
  useEffect(() => {
    app = forApp;
    if (!ready) { set('none'); return; }
    if (state === 'none') set('unknown');
    // Android shows no alert without a group, and wants the groups before it asks the person.
    Promise.all(ALERT_CHANNELS.map((c) => Notifications.setNotificationChannelAsync(c.id, {
      name: c.name[forApp], description: c.note[forApp],
      importance: c.id === 'urgent' ? Notifications.AndroidImportance.MAX : c.loud ? Notifications.AndroidImportance.HIGH : Notifications.AndroidImportance.DEFAULT,
      vibrationPattern: c.id === 'urgent' ? [0, 400, 200, 400, 200, 400] : [0, 250],
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    }))).then(refresh, refresh);

    const press = (r: Notifications.NotificationResponse) => {
      const key = r.notification.request.identifier;
      if (opened.current === key) return;
      opened.current = key;
      Notifications.clearLastNotificationResponse();
      const a = read(r.notification);
      if (!a) return;
      if (a.id) markNotificationsRead(supabase(), [a.id]).catch(() => {});
      const to = alertScreen(forApp, a);
      router.push(to ? { pathname: to.pathname as '/', params: to.params } : '/notifications');
    };
    // The alert that opened the app, or was pressed while the app was locked.
    const last = Notifications.getLastNotificationResponse();
    const soon = last ? setTimeout(() => press(last), 300) : undefined;
    const subs = [
      Notifications.addNotificationResponseReceivedListener(press),
      Notifications.addPushTokenListener((t) => { keep(String(t.data)).catch(() => {}); }),
      // Back from the phone's settings.
      AppState.addEventListener('change', (s) => { if (s === 'active') refresh(); }),
    ];
    return () => { clearTimeout(soon); subs.forEach((x) => x.remove()); };
  }, [forApp, ready]);
  return null;
}

/** The list in the app was opened: take the same alerts off the phone's own list. */
export const clearPhoneAlerts = () => Notifications.dismissAllNotificationsAsync().catch(() => {});

/** Runs when an alert comes in while the app is open, so the screen shows the news at once. */
export function useOnAlert(fn: () => void) {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => { const s = Notifications.addNotificationReceivedListener(() => latest.current()); return () => s.remove(); }, []);
}

const LATER = 'push.later';
/** On the first screen until the person decides. "Not now" hides it for a week. */
export function PushCard({ title, text }: { title: string; text: string }) {
  const push = usePush();
  const [hidden, setHidden] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => { AsyncStorage.getItem(LATER).then((v) => setHidden(!!v && Date.now() - Number(v) < 7 * 86400_000), () => setHidden(false)); }, []);
  if (hidden || (push !== 'ask' && push !== 'off')) return null;
  return (
    <Card style={{ marginBottom: 16 }}>
      <View style={{ flexDirection: 'row', gap: 14 }}>
        <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="notifications" size={22} color={colors.main} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <T style={{ fontWeight: '700', fontSize: 17 }}>{title}</T>
          <T style={{ color: colors.textSecondary, marginTop: 4, fontSize: 15 }}>{push === 'off' ? 'Alerts are switched off in the settings of this phone.' : text}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
            <SmallButton label={push === 'off' ? 'Open settings' : 'Turn on alerts'} busy={busy} onPress={async () => { setBusy(true); await turnOnAlerts().catch(() => {}); setBusy(false); }} />
            <SmallButton label="Not now" kind="quiet" onPress={() => { setHidden(true); AsyncStorage.setItem(LATER, String(Date.now())).catch(() => {}); }} />
          </View>
        </View>
      </View>
    </Card>
  );
}

/** A row for the Me and More lists: on or off, and the place to change it. */
export function PushRow({ first }: { first?: boolean }) {
  const push = usePush();
  if (push === 'none' || push === 'unknown') return null;
  const note = { on: 'This phone rings, also when the app is closed', ask: 'This phone does not ring yet', off: 'Switched off in the phone’s settings', failed: 'Could not be switched on. Press to try again' }[push];
  return <ListRow first={first} icon="notifications-outline" label="Alerts on this phone" note={note} value={push === 'on' ? 'On' : 'Off'} tone={push === 'on' ? undefined : 'warn'}
    onPress={() => { if (push === 'on') Linking.openSettings(); else turnOnAlerts().catch(() => {}); }} />;
}
