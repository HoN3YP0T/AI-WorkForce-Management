import AsyncStorage from '@react-native-async-storage/async-storage';
import { myDuties, type MyDuty } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Card, Loading, Message, Screen, T, Title, fontHead, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { addDays, dubaiTime, dubaiToday, minutesText } from '@workforce/validation';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Location from 'expo-location';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, View } from 'react-native';
import { distanceM, punch, type PunchResult } from '../../lib/punches';
import { startTracking, stopTracking } from '../../lib/tracking';

const t = strings('en');
const WHY_KEY = 'workforce.whyShown.v2'; // v2: location is now shared during the shift, so everyone sees it again

type Step = 'why' | 'locating' | 'far' | 'camera' | 'review' | 'sending' | 'done';
type Fix = { lat: number; lng: number; accuracy: number | null; distance: number };

/** Clock in or out: explain once, check the place, take a selfie, send (or keep offline). */
export default function Clock() {
  const { duty: dutyId, kind } = useLocalSearchParams<{ duty: string; kind: 'clock_in' | 'clock_out' }>();
  const { profile } = useAuth();
  const [duty, setDuty] = useState<MyDuty | null>(null);
  const [step, setStep] = useState<Step>('locating');
  const [fix, setFix] = useState<Fix | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [result, setResult] = useState<PunchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [camPerm, askCam] = useCameraPermissions();
  const cam = useRef<CameraView>(null);
  const label = kind === 'clock_out' ? t.clockOut : t.clockIn;

  useEffect(() => {
    (async () => {
      const today = dubaiToday();
      const list = await myDuties(supabase(), addDays(today, -1), addDays(today, 1));
      setDuty(list.find((d) => d.id === dutyId) ?? null);
      setStep((await AsyncStorage.getItem(WHY_KEY)) ? 'locating' : 'why');
    })().catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [dutyId]);

  const locate = useCallback(async () => {
    if (!duty) return;
    setError(null);
    setStep('locating');
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') {
      setError(t.needLocation);
      setStep('far');
      return;
    }
    try {
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const f = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? null, distance: 0 };
      f.distance = distanceM(f.lat, f.lng, duty.hotel_lat, duty.hotel_lng);
      setFix(f);
      // Same allowance as the server: the hotel's distance plus up to 50 m of GPS error.
      setStep(f.distance <= duty.clock_radius_m + Math.min(f.accuracy ?? 0, 50) ? 'camera' : 'far');
    } catch {
      setError('Your location could not be found. Turn on location (GPS) and try again.');
      setStep('far');
    }
  }, [duty]);

  useEffect(() => { if (duty && step === 'locating') locate(); }, [duty]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error && !duty) return <Screen><Title>{label}</Title><Message error={error} /><Button label="Back" kind="quiet" onPress={() => router.back()} /></Screen>;
  if (!duty) return <Loading />;

  const head = (
    <Title sub={`${duty.hotel_name}, ${dubaiTime(duty.starts_at)} – ${dubaiTime(duty.ends_at)}`}>{label}</Title>
  );

  if (step === 'why') {
    return (
      <Screen>
        <Title>{t.whyTitle}</Title>
        <Card><T style={{ fontSize: 18 }}>{'📍 ' + t.whyLocation}</T></Card>
        <Card><T style={{ fontSize: 18 }}>{'📶 ' + t.whyOff}</T></Card>
        <Card><T style={{ fontSize: 18 }}>{'🤳 ' + t.whySelfie}</T></Card>
        <Button label={t.whyOk} onPress={async () => { await AsyncStorage.setItem(WHY_KEY, '1'); locate(); }} />
        <Button label="Back" kind="quiet" onPress={() => router.back()} />
      </Screen>
    );
  }

  if (step === 'locating') return <Screen>{head}<Card><T style={{ fontSize: 18 }}>{t.findingYou}…</T></Card></Screen>;

  if (step === 'far') {
    return (
      <Screen>
        {head}
        <Message error={error ?? (fix ? t.tooFar(fix.distance >= 1000 ? `${(fix.distance / 1000).toFixed(1)} km` : `${Math.round(fix.distance)} m`, duty.hotel_name, duty.clock_radius_m) : null)} />
        <Button label={t.tryAgain} onPress={locate} />
        <Button label="Back" kind="quiet" onPress={() => router.back()} />
      </Screen>
    );
  }

  if (step === 'camera') {
    if (!camPerm?.granted) {
      return (
        <Screen>
          {head}
          <Card><T style={{ fontSize: 18 }}>{t.needCamera}</T></Card>
          <Button label={t.allow} onPress={askCam} />
          <Button label="Back" kind="quiet" onPress={() => router.back()} />
        </Screen>
      );
    }
    return (
      <Screen scroll={false}>
        {head}
        <View style={{ flex: 1, borderRadius: 24, overflow: 'hidden', backgroundColor: '#000', minHeight: 360 }}>
          <CameraView ref={cam} style={{ flex: 1 }} facing="front" animateShutter={false} />
        </View>
        <Button label={t.takeSelfie} kind="highlight" onPress={async () => {
          try {
            const shot = await cam.current?.takePictureAsync({ quality: 0.5, skipProcessing: true });
            if (shot?.uri) { setPhoto(shot.uri); setStep('review'); }
          } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
        }} />
        <Message error={error} />
      </Screen>
    );
  }

  if (step === 'review' || step === 'sending') {
    return (
      <Screen>
        {head}
        {photo ? <Image source={{ uri: photo }} style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: 24, marginBottom: 12 }} /> : null}
        <T style={{ color: colors.textSecondary, marginBottom: 8 }}>{`${Math.round(fix?.distance ?? 0)} m from the hotel`}</T>
        <Message error={error} />
        <Button label={label} kind="highlight" busy={step === 'sending'} onPress={async () => {
          if (!photo || !fix || !profile?.employee_id) return;
          setStep('sending');
          setError(null);
          const r = await punch({
            dutyId: duty.id, kind: kind ?? 'clock_in', deviceTime: new Date().toISOString(), lat: fix.lat, lng: fix.lng,
            accuracy: fix.accuracy, selfiePath: '', deviceId: null, employeeId: profile.employee_id, photoUri: photo, hotelName: duty.hotel_name,
          }).catch((e): PunchResult => ({ status: 'refused', message: e instanceof Error ? e.message : String(e) }));
          if (r.status === 'refused') { setError(r.message); setStep('review'); return; }
          // Location during the shift: on from clock-in (even one saved on the phone) to clock-out.
          if (kind === 'clock_out') await stopTracking().catch(() => {});
          else await startTracking({ dutyId: duty.id, endsAt: duty.ends_at, hotelName: duty.hotel_name }, fix).catch(() => {});
          setResult(r);
          setStep('done');
        }} />
        {step === 'review' && <Button label={t.retake} kind="quiet" onPress={() => { setPhoto(null); setStep('camera'); }} />}
      </Screen>
    );
  }

  // done
  return (
    <Screen>
      {head}
      <Card dark>
        {result?.status === 'sent' ? (
          <>
            <T style={{ color: colors.highlight, fontWeight: '700', fontSize: 18 }}>{'✓ ' + (kind === 'clock_out' ? 'Clocked out' : 'Clocked in')}</T>
            <T style={{ color: '#fff', fontFamily: fontHead, fontSize: 44, marginTop: 6 }}>{dubaiTime(result.at)}</T>
            {kind !== 'clock_out' && (
              <T style={{ color: '#fff', fontSize: 18 }}>{result.state === 'late' ? t.late(minutesText(result.lateMinutes ?? 0)) : t.onTime}</T>
            )}
          </>
        ) : (
          <T style={{ color: '#fff', fontSize: 18 }}>{'⏳ ' + t.savedOnPhone}</T>
        )}
      </Card>
      <Button label="Done" onPress={() => router.back()} />
    </Screen>
  );
}
