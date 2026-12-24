import { askLeave, cancelMyRequest, describeMyRequest, myLeave, myRequests, uploadRequestFile, type MyLeave, type MyRequest } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Card, DarkTitle, DarkTop, Input, Loading, Message, T, Title, fontHead, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { addDays, dubaiToday, isoWeekday, rangeText } from '@workforce/validation';
import { router, useFocusEffect, useIsFocused } from 'expo-router';
import { useCallback, useState } from 'react';
import { Image, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { PhotoTaker } from '../../../lib/photo';
import { StatusTag } from '../../../lib/status';

const t = strings('en');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function trim(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, '');
}
function monthStart(d: string) {
  return d.slice(0, 8) + '01';
}
function nextMonth(m: string, by: number) {
  const y = Number(m.slice(0, 4));
  const mo = Number(m.slice(5, 7)) - 1 + by;
  const d = new Date(Date.UTC(y, mo, 1));
  return d.toISOString().slice(0, 10);
}

/** Ask for leave (approved design employee-5-leave), then see my requests. */
export default function Leave() {
  const focused = useIsFocused();
  const { profile } = useAuth();
  const today = dubaiToday();
  const [types, setTypes] = useState<MyLeave[] | null>(null);
  const [requests, setRequests] = useState<MyRequest[]>([]);
  const [type, setType] = useState('annual');
  const [month, setMonth] = useState(monthStart(addDays(today, 7)));
  const [a, setA] = useState<string | null>(null);
  const [b, setB] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<{ uri: string; bytes: ArrayBuffer } | null>(null);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const db = supabase();
      const [l, r] = await Promise.all([myLeave(db), myRequests(db, 30)]);
      setTypes(l);
      setRequests(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useFocusEffect(useCallback(() => {
    load();
    const h = setInterval(load, 60_000);   // the office may answer while the screen is open
    return () => clearInterval(h);
  }, [load]));

  if (!types && !error) return <Loading />;
  if (camera) {
    return (
      <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={s.page}>
        <Title>{t.takePhoto}</Title>
        <PhotoTaker onCancel={() => setCamera(false)} onDone={(p) => { setPhoto(p); setCamera(false); }} />
      </ScrollView>
    );
  }

  const annual = types?.find((x) => x.code === 'annual');
  const annualLeft = annual?.balance != null ? annual.balance - annual.waiting_days : 0;
  const current = types?.find((x) => x.code === type);
  const len = a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1 : 0;
  const leaveRequests = requests;

  // Calendar cells, Monday first.
  const first = month;
  const lead = isoWeekday(first) - 1;
  const daysIn = Number(addDays(nextMonth(month, 1), -1).slice(8));
  const cells: (string | null)[] = [...Array.from({ length: lead }, () => null), ...Array.from({ length: daysIn }, (_, i) => addDays(first, i))];
  const earliest = type === 'sick' ? addDays(today, -7) : today;

  const pick = (d: string) => {
    setSent(false);
    if (a && a === b && d > a) setB(d);
    else { setA(d); setB(d); }
  };

  const send = async () => {
    if (!a || !b || !profile?.employee_id) { setError(t.pickDays); return; }
    setBusy(true);
    setError(null);
    try {
      const db = supabase();
      const path = photo ? await uploadRequestFile(db, profile.employee_id, `${type}-note.jpg`, photo.bytes, 'image/jpeg') : null;
      await askLeave(db, { type, start: a, end: b, note: note.trim() || undefined, attachment: path });
      setSent(true);
      setA(null); setB(null); setNote(''); setPhoto(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={s.page} keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <DarkTop focused={focused} style={{ marginHorizontal: -20, marginBottom: 18 }}>
        <DarkTitle title={t.askForLeave} onBack={() => router.navigate('/me')} />
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 14 }}>
          <T style={{ fontFamily: fontHead, fontSize: 44, lineHeight: 50, color: colors.highlight }}>{trim(annualLeft)}</T>
          <T style={{ color: colors.heroText, fontSize: 15 }}>{t.annualLeftWords}</T>
        </View>
      </DarkTop>

      <View style={s.types}>
        {types?.map((x) => (
          <Pressable key={x.code} accessibilityRole="button" accessibilityState={{ selected: x.code === type }}
            onPress={() => { setType(x.code); setSent(false); }}
            style={[s.type, x.code === type && { backgroundColor: colors.main }]}>
            <T style={x.code === type ? [s.typeText, { color: '#fff' }] : s.typeText}>{x.name}</T>
          </Pressable>
        ))}
      </View>

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Month before" onPress={() => setMonth(nextMonth(month, -1))} style={s.arrow}><T style={s.arrowText}>‹</T></Pressable>
          <T style={{ fontWeight: '700', fontSize: 18 }}>{`${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`}</T>
          <Pressable accessibilityRole="button" accessibilityLabel="Next month" onPress={() => setMonth(nextMonth(month, 1))} style={s.arrow}><T style={s.arrowText}>›</T></Pressable>
        </View>
        <View style={s.grid}>
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <T key={i} style={s.head}>{d}</T>)}
          {cells.map((d, i) => {
            if (!d) return <View key={`e${i}`} style={s.cell} />;
            const inRange = a && b && d >= a && d <= b;
            const isEnd = d === a || d === b;
            const off = d < earliest;
            return (
              <Pressable key={d} disabled={off} onPress={() => pick(d)} accessibilityRole="button"
                accessibilityLabel={`${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`} accessibilityState={{ selected: !!inRange, disabled: off }}
                style={[s.cell, inRange && { backgroundColor: colors.tint }, isEnd && { backgroundColor: colors.main }]}>
                <T style={[s.cellText, off ? { color: colors.disabled } : {}, isEnd ? { color: '#fff' } : {}]}>{String(Number(d.slice(8)))}</T>
              </Pressable>
            );
          })}
        </View>
      </Card>

      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <View style={{ flex: 1 }}>
            <T style={{ fontWeight: '700', fontSize: 19 }}>{a && b ? (a === b ? `${Number(a.slice(8))} ${MONTHS[Number(a.slice(5, 7)) - 1]}` : rangeText(a, b)) : t.pickDays}</T>
            {len > 0 && <T style={{ color: colors.textSecondary, marginTop: 2 }}>{t.dayCount(len)}</T>}
          </View>
          {current?.uses_balance ? (
            <View style={{ alignItems: 'flex-end' }}>
              <T style={{ color: colors.textSecondary }}>{t.leftAfter}</T>
              <T style={{ fontFamily: fontHead, fontSize: 30, color: annualLeft - len < 0 ? colors.warning : colors.text }}>{trim(annualLeft - len)}</T>
            </View>
          ) : current?.yearly_days ? (
            <View style={{ alignItems: 'flex-end' }}>
              <T style={{ color: colors.textSecondary }}>{t.annualLeaveLeft}</T>
              <T style={{ fontFamily: fontHead, fontSize: 30 }}>{trim(annualLeft)}</T>
            </View>
          ) : null}
        </View>
        {current?.yearly_days ? <T style={{ color: colors.textSecondary, marginTop: 6 }}>{t.usedThisYear(current.used_this_year, current.yearly_days)}</T> : null}
      </Card>

      <Pressable accessibilityRole="button" onPress={() => setCamera(true)} style={s.attach}>
        {photo ? <Image source={{ uri: photo.uri }} style={{ width: 48, height: 48, borderRadius: 10 }} /> : <T style={{ fontSize: 24 }}>📷</T>}
        <T style={{ fontWeight: '600', fontSize: 17, flex: 1 }}>{photo ? t.photoAdded : current?.needs_attachment ? t.addSickNote : t.addPhotoOptional}</T>
      </Pressable>
      <Input label={t.note} value={note} onChangeText={setNote} maxLength={300} />

      <Message error={error} ok={sent ? t.managerWillAnswer : null} />
      <Button label={sent ? t.requestSent : t.sendRequest} kind={sent ? 'done' : 'main'} busy={busy}
        disabled={!a || !b || (current?.needs_attachment && !photo)} onPress={send} />

      <T style={{ fontWeight: '700', fontSize: 20, marginTop: 24, marginBottom: 8 }}>{t.myRequests}</T>
      {leaveRequests.map((r) => (
        <Card key={r.kind + r.id}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
            <T style={{ fontWeight: '600', fontSize: 17, flex: 1 }}>{describeMyRequest(r)}</T>
            <StatusTag status={r.status} />
          </View>
          {r.decision_note ? <T style={{ color: colors.textSecondary, marginTop: 6 }}>{`"${r.decision_note}"`}</T> : null}
          {r.status === 'pending' && (
            <Button label={t.cancelRequest} kind="plain" onPress={async () => {
              try { await cancelMyRequest(supabase(), r.kind, r.id); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
            }} />
          )}
        </Card>
      ))}
      {leaveRequests.length === 0 && <T style={{ color: colors.textSecondary }}>{t.noRequests}</T>}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { paddingHorizontal: 20, paddingBottom: 32, backgroundColor: colors.background, flexGrow: 1 },
  types: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  type: { minHeight: 48, paddingHorizontal: 18, borderRadius: 16, backgroundColor: colors.tint, justifyContent: 'center' },
  typeText: { fontSize: 17, fontWeight: '600' },
  arrow: { width: 48, height: 48, borderRadius: 16, backgroundColor: colors.quiet, alignItems: 'center', justifyContent: 'center' },
  arrowText: { fontSize: 24, fontWeight: '700' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  head: { width: '14.28%', textAlign: 'center', color: colors.textSecondary, paddingVertical: 6, fontSize: 15 },
  cell: { width: '14.28%', height: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 14 },
  cellText: { fontSize: 17, fontWeight: '600' },
  attach: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.card, borderRadius: 20, padding: 16, minHeight: 64, marginBottom: 16, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.line },
});
