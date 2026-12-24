import { strings } from '@workforce/i18n';
import { colors } from '@workforce/tokens';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { AppState, Linking, Modal, Platform, StyleSheet, View } from 'react-native';
import { Button, T } from './ui';

const t = strings('en');

// Optional: a public GitHub project ("owner/name") that holds only the APK files. Without it the apps
// do not look for updates. The build number is set at build time.
const REPO = process.env.EXPO_PUBLIC_UPDATES_REPO || '';
export const BUILD_NUMBER = Number(process.env.EXPO_PUBLIC_BUILD_NUMBER || 0);
const SIX_HOURS = 6 * 60 * 60 * 1000;

export type AppUpdate = { build: number; url: string; notes: string };

/** The newest release for this app, if it is newer than the one installed. Null when up to date or offline. */
export async function findUpdate(apk: string): Promise<AppUpdate | null> {
  if (!REPO || !BUILD_NUMBER) return null; // updates not set up, or a development build
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
  if (!res.ok) return null;
  const rel = (await res.json()) as { tag_name?: string; body?: string | null; assets?: { name: string; browser_download_url: string }[] };
  const build = Number(/(\d+)$/.exec(rel.tag_name ?? '')?.[1] ?? 0);
  const asset = rel.assets?.find((a) => a.name.startsWith(`${apk}-`) && a.name.endsWith('.apk'));
  if (!asset || build <= BUILD_NUMBER) return null;
  // Only open GitHub's own download address.
  if (!/^https:\/\/github\.com\//.test(asset.browser_download_url)) return null;
  return { build, url: asset.browser_download_url, notes: (rel.body ?? '').trim() };
}

/**
 * Downloads the new APK inside the app and opens Android's own install screen for it.
 * The person still confirms the install there (Android requires that); the browser never opens.
 * Falls back to the browser only if the download or the install screen fails.
 */
export function useInstaller() {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const install = useCallback(async (u: AppUpdate) => {
    if (Platform.OS !== 'android' || !FileSystem.cacheDirectory) { Linking.openURL(u.url); return; }
    setError(null);
    setProgress(0);
    const target = `${FileSystem.cacheDirectory}update-${u.build}.apk`;
    try {
      await FileSystem.deleteAsync(target, { idempotent: true });
      const task = FileSystem.createDownloadResumable(u.url, target, {}, (p) => {
        if (p.totalBytesExpectedToWrite > 0) setProgress(p.totalBytesWritten / p.totalBytesExpectedToWrite);
      });
      const res = await task.downloadAsync();
      if (!res || res.status !== 200) throw new Error(`download failed (${res?.status ?? 'no answer'})`);
      const contentUri = await FileSystem.getContentUriAsync(res.uri);
      setProgress(1);
      await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
        data: contentUri,
        type: 'application/vnd.android.package-archive',
        flags: 1, // FLAG_GRANT_READ_URI_PERMISSION, so the installer can read the file
      });
      setProgress(null);
    } catch (e) {
      setProgress(null);
      setError(t.updateFailed);
      Linking.openURL(u.url);
    }
  }, []);
  return { install, progress, error };
}

/** Asks to update when a newer version is out. Checks at start and when the app comes back, at most every 6 hours. */
export function UpdatePrompt({ apk }: { apk: string }) {
  const [update, setUpdate] = useState<AppUpdate | null>(null);
  const last = useRef(0);
  const dismissed = useRef(0);
  const check = useCallback(() => {
    if (Date.now() - last.current < SIX_HOURS) return;
    last.current = Date.now();
    findUpdate(apk).then((u) => { if (u && u.build > dismissed.current) setUpdate(u); }).catch(() => undefined);
  }, [apk]);
  useEffect(() => {
    check();
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') check(); });
    return () => sub.remove();
  }, [check]);
  const installer = useInstaller();
  if (!update) return null;
  const close = () => { dismissed.current = update.build; setUpdate(null); };
  const busy = installer.progress !== null;
  return (
    <Modal transparent animationType="fade" visible onRequestClose={close}>
      <View style={s.shade}>
        <View style={s.box}>
          <T style={s.title}>{t.updateAvailable}</T>
          <T style={{ color: colors.textSecondary, marginBottom: 8 }}>{t.updateText}</T>
          {update.notes ? <T style={{ marginBottom: 16 }}>{update.notes.slice(0, 300)}</T> : null}
          {busy ? (
            <View style={{ marginBottom: 8 }}>
              <T style={{ marginBottom: 8 }}>{t.downloading(Math.round((installer.progress ?? 0) * 100))}</T>
              <View style={s.track}><View style={[s.fill, { width: `${Math.round((installer.progress ?? 0) * 100)}%` }]} /></View>
            </View>
          ) : null}
          {installer.error ? <T style={{ color: colors.warning, marginBottom: 8 }}>{installer.error}</T> : null}
          <Button label={t.updateNow} busy={busy} onPress={() => installer.install(update)} />
          <Button label={t.updateLater} kind="quiet" onPress={close} disabled={busy} />
        </View>
      </View>
    </Modal>
  );
}

/** "App version" line with a Check for updates button, for a settings or profile screen. */
export function UpdateCheck({ apk, version }: { apk: string; version: string }) {
  const [state, setState] = useState<'idle' | 'checking' | 'none'>('idle');
  const [update, setUpdate] = useState<AppUpdate | null>(null);
  const installer = useInstaller();
  const busy = installer.progress !== null;
  return (
    <View style={{ marginTop: 8, marginBottom: 8 }}>
      <T style={{ color: colors.textSecondary, textAlign: 'center', marginBottom: 8 }}>
        {`${t.appVersion} ${version}${BUILD_NUMBER ? ` (${BUILD_NUMBER})` : ''}`}
      </T>
      {update
        ? <Button label={busy ? t.downloading(Math.round((installer.progress ?? 0) * 100)) : t.updateNow} busy={false} disabled={busy} onPress={() => installer.install(update)} />
        : <Button label={state === 'checking' ? t.checking : state === 'none' ? t.upToDate : t.checkForUpdates} kind="quiet"
            disabled={state === 'checking'}
            onPress={async () => {
              setState('checking');
              const u = await findUpdate(apk).catch(() => null);
              setUpdate(u); setState(u ? 'idle' : 'none');
            }} />}
    </View>
  );
}

const s = StyleSheet.create({
  shade: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 24 },
  box: { backgroundColor: colors.background, borderRadius: 24, padding: 22 },
  title: { fontSize: 24, fontWeight: '700', marginBottom: 6 },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.quiet, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4, backgroundColor: colors.main },
});
