// Clock in and out, with an offline queue. A punch made without internet is kept on
// the phone with its own time and place, and sent later marked as offline.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppError, clockPunch, uploadSelfie, type Punch } from '@workforce/api';
import { supabase } from '@workforce/mobile';
import { Directory, File, Paths } from 'expo-file-system';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as Network from 'expo-network';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

const KEY = 'workforce.punchQueue.v1';

export type QueuedPunch = Punch & { employeeId: string; fileUri: string; savedAt: string; error?: string; hotelName: string };

function randomId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

async function readQueue(): Promise<QueuedPunch[]> {
  try {
    return JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]') as QueuedPunch[];
  } catch {
    return [];
  }
}

async function writeQueue(q: QueuedPunch[]) {
  await AsyncStorage.setItem(KEY, JSON.stringify(q));
  listeners.forEach((l) => l(q));
}

const listeners = new Set<(q: QueuedPunch[]) => void>();

/** Shrink the selfie (about 40 KB) and keep it in the app's own folder until it is sent. */
export async function keepSelfie(photoUri: string, ref: string): Promise<string> {
  const small = await manipulateAsync(photoUri, [{ resize: { width: 480 } }], { compress: 0.6, format: SaveFormat.JPEG });
  const dir = new Directory(Paths.document, 'punches');
  if (!dir.exists) dir.create();
  const dest = new File(dir, `${ref}.jpg`);
  new File(small.uri).copy(dest);
  return dest.uri;
}

/** Is this a network problem (try later) rather than a rule saying no? */
function isNetworkError(e: unknown) {
  if (e instanceof AppError) return false;
  const m = e instanceof Error ? e.message : String(e);
  return /network|fetch|timed? ?out|failed to|offline|socket|ECONN/i.test(m);
}

async function send(p: QueuedPunch, offline: boolean) {
  const db = supabase();
  const bytes = await new File(p.fileUri).arrayBuffer();
  const path = await uploadSelfie(db, p.employeeId, `${p.clientRef}.jpg`, bytes);
  return clockPunch(db, { ...p, selfiePath: path, offline });
}

export type PunchResult =
  | { status: 'sent'; at: string; state?: string; lateMinutes?: number }
  | { status: 'saved' }
  | { status: 'refused'; message: string };

/** Clock in or out now. Tries the internet first; keeps it on the phone if there is none. */
export async function punch(p: Omit<QueuedPunch, 'clientRef' | 'savedAt' | 'offline' | 'fileUri'> & { photoUri: string }): Promise<PunchResult> {
  const clientRef = randomId();
  const fileUri = await keepSelfie(p.photoUri, clientRef);
  const item: QueuedPunch = { ...p, clientRef, fileUri, savedAt: new Date().toISOString(), offline: false };
  const net = await Network.getNetworkStateAsync().catch(() => null);
  if (net && net.isInternetReachable === false) {
    await writeQueue([...(await readQueue()), { ...item, offline: true }]);
    return { status: 'saved' };
  }
  try {
    const r = await send(item, false);
    new File(fileUri).delete();
    return { status: 'sent', at: r.at, state: r.state, lateMinutes: r.late_minutes };
  } catch (e) {
    if (isNetworkError(e)) {
      await writeQueue([...(await readQueue()), { ...item, offline: true }]);
      return { status: 'saved' };
    }
    new File(fileUri).delete();
    return { status: 'refused', message: e instanceof Error ? e.message : String(e) };
  }
}

let syncing = false;
/** Send everything saved on the phone. Punches the rules refuse stay with their reason. */
export async function syncPunches(): Promise<void> {
  if (syncing) return;
  syncing = true;
  try {
    const q = await readQueue();
    const left: QueuedPunch[] = [];
    for (const item of q) {
      if (item.error) { left.push(item); continue; }
      try {
        await send(item, true);
        const f = new File(item.fileUri);
        if (f.exists) f.delete();
      } catch (e) {
        left.push(isNetworkError(e) ? item : { ...item, error: e instanceof Error ? e.message : String(e) });
      }
    }
    await writeQueue(left);
  } finally {
    syncing = false;
  }
}

export async function dropPunch(clientRef: string) {
  const q = await readQueue();
  const item = q.find((x) => x.clientRef === clientRef);
  if (item) {
    const f = new File(item.fileUri);
    if (f.exists) f.delete();
  }
  await writeQueue(q.filter((x) => x.clientRef !== clientRef));
}

/** The queue, kept up to date, and sent whenever the app opens, every minute and when the internet returns. */
export function usePunchQueue() {
  const [queue, setQueue] = useState<QueuedPunch[]>([]);
  const refresh = useCallback(async () => setQueue(await readQueue()), []);
  useEffect(() => {
    refresh();
    listeners.add(setQueue);
    syncPunches().catch(() => {});
    const timer = setInterval(() => syncPunches().catch(() => {}), 60_000);
    const app = AppState.addEventListener('change', (s) => { if (s === 'active') syncPunches().catch(() => {}); });
    const net = Network.addNetworkStateListener((s) => { if (s.isInternetReachable) syncPunches().catch(() => {}); });
    return () => {
      listeners.delete(setQueue);
      clearInterval(timer);
      app.remove();
      net.remove();
    };
  }, [refresh]);
  return { queue, sync: syncPunches, drop: dropPunch };
}

/** Distance in metres (same formula as the server). */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number) {
  const r = (x: number) => (x * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(a)));
}
