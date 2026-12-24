// Location during shifts. From clock-in to clock-out the phone takes a point every few
// minutes and keeps it on the phone until it can be sent. When location or internet is off, the phone writes
// that down too, so the office can see for how long. Tracking stops at clock-out, or by itself 2 hours after
// the duty's planned end.
//
// How it runs on Android: a location "foreground service" with a notification ("Shift tracking on"), started
// right after clock-in while the app is open. It keeps running when the app is in the background or swiped away.
// A light check every 15 minutes (WorkManager) notes when location is off or tracking stopped (phone restarted).
//
// This file must be loaded when the app's JavaScript starts (see index.js), because Android can wake the app
// in the background to hand it new points.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppError, trackPoints, type TrackPoint } from '@workforce/api';
import { supabase } from '@workforce/mobile';
import * as BackgroundTask from 'expo-background-task';
import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import * as Network from 'expo-network';
import * as TaskManager from 'expo-task-manager';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

export const LOCATION_TASK = 'workforce-shift-location';
export const CHECK_TASK = 'workforce-shift-check';
const STATE_KEY = 'workforce.track.state.v1';
const QUEUE_KEY = 'workforce.track.queue.v1';
const LAST_KEY = 'workforce.track.last.v1';
const LAST_POINT_KEY = 'workforce.track.lastPoint.v1';
const EVERY_MS = 5 * 60_000;            // a point every 5 minutes (rule "tracking" on the server)
const AFTER_END_MS = 2 * 3600_000;      // stop by itself 2 hours after the duty's planned end
const MAX_QUEUE = 3000;                 // about 10 days of points; oldest dropped first

export type TrackState = { dutyId: string; endsAt: string; hotelName: string; startedAt: string };
type Queued = TrackPoint & { dutyId: string };
type Health = { gps: boolean; allowed: boolean; running: boolean; net: boolean };

/* ---------- Small store, one writer at a time ---------- */

let lock: Promise<unknown> = Promise.resolve();
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = lock.then(fn, fn);
  lock = run.catch(() => {});
  return run;
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const v = await AsyncStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function readTrackState(): Promise<TrackState | null> {
  return readJson<TrackState | null>(STATE_KEY, null);
}

const listeners = new Set<(h: TrackHealth) => void>();
export type TrackHealth = { on: boolean; dutyId?: string; gps: boolean; allowed: boolean; running: boolean; net: boolean; waiting: number };

function addPoints(points: Queued[]) {
  return locked(async () => {
    const q = await readJson<Queued[]>(QUEUE_KEY, []);
    const all = [...q, ...points];
    await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(all.slice(Math.max(0, all.length - MAX_QUEUE))));
  });
}

async function online(): Promise<boolean> {
  try {
    const s = await Network.getNetworkStateAsync();
    return !!s.isConnected && s.isInternetReachable !== false;
  } catch {
    return false;
  }
}

async function battery(): Promise<number | null> {
  try {
    const b = await Battery.getBatteryLevelAsync();
    return b >= 0 ? Math.round(b * 100) : null;
  } catch {
    return null;
  }
}

/** Tracking counts as running when Android has the task and a point came in the last 20 minutes. */
async function health(): Promise<Health> {
  const [gps, perm, started, net, lastPoint, st] = await Promise.all([
    Location.hasServicesEnabledAsync().catch(() => false),
    Location.getForegroundPermissionsAsync().then((p) => p.granted).catch(() => false),
    Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false),
    online(),
    AsyncStorage.getItem(LAST_POINT_KEY),
    readTrackState(),
  ]);
  const since = Math.max(Number(lastPoint ?? 0), st ? new Date(st.startedAt).getTime() : 0);
  return { gps, allowed: perm, running: started && Date.now() - since < 4 * EVERY_MS, net };
}

/** Write a status point when something is wrong, or when it comes right again. */
async function noteHealth(st: TrackState, h: Health) {
  const note: TrackPoint['note'] = !h.allowed ? 'permission_off' : !h.gps ? 'gps_off' : !h.running ? 'tracking_stopped' : 'ok';
  const key = `${note}|${h.net}`;
  const last = await AsyncStorage.getItem(LAST_KEY);
  if (last === key) return; // nothing new to say
  await AsyncStorage.setItem(LAST_KEY, key);
  if (last === null && key === 'ok|true') return; // fine from the start
  await addPoints([{ dutyId: st.dutyId, at: new Date().toISOString(), kind: 'status', gps: h.gps && h.allowed, net: h.net, battery: await battery(), note }]);
}

/* ---------- Sending ---------- */

function isNetworkError(e: unknown) {
  if (e instanceof AppError) return false;
  const m = e instanceof Error ? e.message : String(e);
  return /network|fetch|timed? ?out|failed to|offline|socket|ECONN|JWT|401/i.test(m);
}

let sending = false;
/** Send saved points. Keeps them when there is no internet or the clock-in is still on the phone. */
export async function sendTrackPoints(): Promise<{ stop: boolean }> {
  if (sending) return { stop: false };
  sending = true;
  let stop = false;
  try {
    const q = await readJson<Queued[]>(QUEUE_KEY, []);
    if (!q.length) return { stop };
    if (!(await online())) return { stop };
    const sent = new Set<Queued>();
    const byDuty = new Map<string, Queued[]>();
    for (const p of q) byDuty.set(p.dutyId, [...(byDuty.get(p.dutyId) ?? []), p]);
    const st = await readTrackState();
    for (const [dutyId, pts] of byDuty) {
      for (let i = 0; i < pts.length; i += 300) {
        const chunk = pts.slice(i, i + 300);
        try {
          const r = await trackPoints(supabase(), dutyId, chunk.map(({ dutyId: _d, ...p }) => p));
          chunk.forEach((p) => sent.add(p));
          if (r.stop && st?.dutyId === dutyId) stop = true;
        } catch (e) {
          if (e instanceof AppError && e.raw.includes('APP_TRACK_WAIT')) break; // clock-in not sent yet: keep them
          if (isNetworkError(e)) return { stop };
          chunk.forEach((p) => sent.add(p)); // refused by the rules (duty cancelled ...): drop them
        }
      }
    }
    await locked(async () => {
      const now = await readJson<Queued[]>(QUEUE_KEY, []);
      await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(now.filter((p) => ![...sent].some((s) => s.dutyId === p.dutyId && s.at === p.at && s.kind === p.kind))));
    });
    return { stop };
  } finally {
    sending = false;
  }
}

/* ---------- Background work (runs even when the app is closed) ---------- */

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  const st = await readTrackState();
  if (!st) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK).catch(() => {});
    return;
  }
  if (error) {
    await noteHealth(st, await health());
    return;
  }
  const net = await online();
  const batt = await battery();
  const points: Queued[] = (data?.locations ?? []).map((l) => ({
    dutyId: st.dutyId, at: new Date(l.timestamp).toISOString(), kind: 'location', lat: l.coords.latitude, lng: l.coords.longitude,
    acc: l.coords.accuracy ?? null, gps: true, net, battery: batt,
  }));
  if (points.length) {
    await addPoints(points);
    await AsyncStorage.setItem(LAST_POINT_KEY, String(Date.now()));
  }
  const { stop } = await sendTrackPoints().catch(() => ({ stop: false }));
  if (stop || Date.now() > new Date(st.endsAt).getTime() + AFTER_END_MS) await stopTracking();
});

TaskManager.defineTask(CHECK_TASK, async () => {
  try {
    const st = await readTrackState();
    if (!st) {
      await BackgroundTask.unregisterTaskAsync(CHECK_TASK).catch(() => {});
      return BackgroundTask.BackgroundTaskResult.Success;
    }
    if (Date.now() > new Date(st.endsAt).getTime() + AFTER_END_MS) {
      await stopTracking();
      return BackgroundTask.BackgroundTaskResult.Success;
    }
    await noteHealth(st, await health());
    await sendTrackPoints();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/* ---------- Start and stop ---------- */

async function startUpdates() {
  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: Location.Accuracy.Balanced,     // Wi-Fi and mobile network, GPS when needed: kind to the battery
    timeInterval: EVERY_MS,
    distanceInterval: 0,                      // a point every 5 minutes even when standing still
    pausesUpdatesAutomatically: false,
    foregroundService: {
      notificationTitle: 'MyWorkforce: shift tracking on',
      notificationBody: 'Your location is shared with the office until you clock out.',
      notificationColor: '#1746FF',
      killServiceOnDestroy: false,
    },
  });
}

/**
 * Start tracking after a clock-in (online or saved on the phone). Must be called while the app is open.
 * `first` is the place used for the clock-in, kept as the first point.
 */
export async function startTracking(st: Omit<TrackState, 'startedAt'>, first?: { lat: number; lng: number; accuracy: number | null }): Promise<string | null> {
  const state: TrackState = { ...st, startedAt: new Date().toISOString() };
  await AsyncStorage.setItem(STATE_KEY, JSON.stringify(state));
  await AsyncStorage.multiRemove([LAST_KEY, LAST_POINT_KEY]);
  if (first) {
    await addPoints([{ dutyId: st.dutyId, at: new Date().toISOString(), kind: 'location', lat: first.lat, lng: first.lng, acc: first.accuracy, gps: true, net: await online(), battery: await battery() }]);
  }
  let problem: string | null = null;
  try {
    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false)) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
    await startUpdates();
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e);
  }
  await BackgroundTask.registerTaskAsync(CHECK_TASK, { minimumInterval: 15 }).catch(() => {});
  await noteHealth(state, await health());
  sendTrackPoints().catch(() => {});
  emit();
  return problem;
}

/** Stop tracking (clock-out, or the duty ended long ago). Points not sent yet stay and are sent later. */
export async function stopTracking() {
  const st = await readTrackState();
  if (st) {
    await addPoints([{ dutyId: st.dutyId, at: new Date().toISOString(), kind: 'status', gps: true, net: await online(), battery: await battery(), note: 'stopped' }]);
  }
  await AsyncStorage.multiRemove([STATE_KEY, LAST_KEY, LAST_POINT_KEY]);
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false)) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK).catch(() => {});
  }
  await BackgroundTask.unregisterTaskAsync(CHECK_TASK).catch(() => {});
  sendTrackPoints().catch(() => {});
  emit();
}

/**
 * Called when the app opens or comes back: make sure tracking runs for the duty you are clocked in on
 * (it stops when the phone restarts, and older app versions did not track), and note when location is off.
 */
export async function keepTracking(current: { dutyId: string; endsAt: string; hotelName: string } | null | undefined) {
  const st = await readTrackState();
  if (current === undefined) {
    // Duties not loaded (no internet): keep what is running and just note the phone's state.
    if (st) await noteHealth(st, await health());
    emit();
    return;
  }
  if (!current) {
    // Clocked out (or the duty was cancelled): stop a tracking left from before.
    if (st) await stopTracking();
    emit();
    return;
  }
  if (Date.now() > new Date(current.endsAt).getTime() + AFTER_END_MS) {
    if (st) await stopTracking();
    return;
  }
  if (!st || st.dutyId !== current.dutyId) {
    await startTracking(current);
    return;
  }
  const h = await health();
  if (!h.running && h.gps && h.allowed && AppState.currentState === 'active') {
    // Stopped (phone restarted), or started while location was off: start again.
    await Location.stopLocationUpdatesAsync(LOCATION_TASK).catch(() => {});
    await startUpdates().catch(() => {});
    await BackgroundTask.registerTaskAsync(CHECK_TASK, { minimumInterval: 15 }).catch(() => {});
  }
  await noteHealth(st, await health());
  await sendTrackPoints().catch(() => {});
  emit();
}

async function emit() {
  if (!listeners.size) return;
  const st = await readTrackState();
  const h = await health();
  const waiting = (await readJson<Queued[]>(QUEUE_KEY, [])).filter((p) => p.kind === 'location').length;
  const out: TrackHealth = { on: !!st, dutyId: st?.dutyId, ...h, waiting };
  listeners.forEach((l) => l(out));
}

/** Tracking status for the Home screen, checked every 30 seconds while the app is open. */
export function useTracking(current: { dutyId: string; endsAt: string; hotelName: string } | null | undefined) {
  const [state, setState] = useState<TrackHealth | null>(null);
  const key = current === undefined ? 'unknown' : current ? `${current.dutyId}|${current.endsAt}` : 'none';
  useEffect(() => {
    listeners.add(setState);
    const run = () => keepTracking(current).catch(() => {});
    run();
    const timer = setInterval(run, 30_000);
    const app = AppState.addEventListener('change', (s) => { if (s === 'active') run(); });
    const net = Network.addNetworkStateListener(() => run());
    return () => {
      listeners.delete(setState);
      clearInterval(timer);
      app.remove();
      net.remove();
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}

/** Ask Android to turn location on (shows the system dialog). */
export async function askToTurnOnLocation() {
  try {
    await Location.enableNetworkProviderAsync();
  } catch {
    // The person said no, or the phone cannot show the dialog.
  }
}
