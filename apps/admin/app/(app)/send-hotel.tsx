import { chosenLines, dayList, sameTeamText, sendCount, sendCounts, sendLabel, sendRows, sendTotal, sentText, shortDay, wantKey, whatsappLink, type SendRow } from '@workforce/api';
import { Avatar, DarkTitle, DarkTop, Loading, Message, SearchBox, Segments, SmallButton, T, fontHead, fontSemi } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { addDays, dubaiToday, longDay } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSend } from '../../lib/send';

const SHOWN = 30;
const people = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'person' : 'people'}`;

/** One hotel on one day: the shift, then tick who goes, then send. Nobody is chosen by the program. */
export default function SendHotel() {
  const params = useLocalSearchParams<{ hotel: string; date?: string }>();
  const insets = useSafeAreaInsets();
  const { board, s } = useSend();
  const [ask, setAsk] = useState<number>(0); // this many duties would be cancelled
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState(false); // also show who is not free
  const [shown, setShown] = useState(SHOWN);
  useEffect(() => { board.open({ hotelId: params.hotel, date: params.date }); }, [board, params.hotel, params.date]);
  const o = board.now(), h = board.hotel(), today = dubaiToday();
  const back = () => (router.canGoBack() ? router.back() : router.replace('/send'));
  if (!h || !o) return (
    <View style={{ flex: 1, backgroundColor: colors.background }}><DarkTop><DarkTitle title="Send staff" onBack={back} /></DarkTop>{s.error ? <View style={{ padding: 20 }}><Message error={s.error} /></View> : <Loading />}</View>
  );

  const closed = board.began(s.shiftId), c = sendCounts(o), label = sendLabel(o), words = !!find.trim();
  const inShift = (id: string) => s.jobs.reduce((a, j) => a + sendCount(o, wantKey(j.id, id)), 0);
  const others = (o.going ?? []).filter((g) => !g.key && !o.off.includes(g.duty_id));
  const rows = sendRows(s, o, find), open = rows.filter((r) => words || busy || !s.jobId || r.on || r.duty_id || r.kind === 'free'), hidden = rows.length - open.length;
  const list = open.slice(0, shown);
  const text = o.sent ? dayList(s, o) : '';
  const fresh = () => { setFind(''); setBusy(false); setShown(SHOWN); };
  const press = () => { if (c.cancel && !ask) { setAsk(c.cancel); return; } setAsk(0); fresh(); void board.send(); };
  const tick = (r: SendRow) => { setAsk(0); void board.tick(r); };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: insets.bottom + 150 }}>
        <DarkTop>
          <DarkTitle title={h.short} sub={longDay(s.date)} onBack={back} />
          <View style={{ marginTop: 14 }}><Segments dark value={s.shiftId} onChange={(x) => { fresh(); board.setShift(x); }} options={board.shiftsOf(h.id).map((x) => ({ value: x.id, label: `${x.name} ${x.start_time.slice(0, 5)}${inShift(x.id) ? `  (${inShift(x.id)})` : ''}` }))} /></View>
        </DarkTop>
        <View style={{ padding: 20, paddingTop: 16 }}>
          <Message error={s.error} />
          {o.sent && (
            <View style={st.done}>
              <T style={{ fontFamily: fontHead, fontSize: 19, color: colors.good }}>{`✓ ${sentText(o.sent)}`}</T>
              {o.sent.failed.map((f) => <T key={f} style={{ color: colors.warning, fontSize: 14.5, marginTop: 4 }}>{f}</T>)}
              {o.sent.quiet && <T style={{ color: colors.warning, fontSize: 14.5, marginTop: 4 }}>{o.sent.quiet}</T>}
              <View style={{ gap: 8, marginTop: 12 }}>
                <SmallButton icon="arrow-forward" label="Another hotel" onPress={back} />
                {!!text && <SmallButton kind="tint" icon="logo-whatsapp" label="WhatsApp the names to the hotel" onPress={() => { void Linking.openURL(whatsappLink(s.contacts.find((x) => x.id === h.id)?.contact_phone, text)); }} />}
              </View>
              {sendTotal(o) > 0 && <>
                <T style={{ color: colors.textSecondary, fontSize: 14.5, marginTop: 14, marginBottom: 8 }}>Same team also on</T>
                <View style={{ flexDirection: 'row', gap: 8 }}>{[1, 2, 3].map((x) => addDays(s.date, x)).map((d) => <View key={d} style={{ flex: 1 }}><SmallButton kind="quiet" label={shortDay(d, today)} onPress={() => { void board.sameTeam(o.date, d); }} /></View>)}</View>
              </>}
            </View>
          )}
          <T style={{ fontFamily: fontHead, fontSize: 18, marginBottom: 10 }}>Tick who goes</T>
          {closed && <T style={{ color: colors.textSecondary, marginBottom: 10 }}>This shift has already started. Change its people on the roster.</T>}
          {o.before && !sendTotal(o) && !o.off.length && <View style={{ marginBottom: 12 }}><SmallButton kind="tint" icon="people-outline" label={s.copying ? 'Checking who can go…' : sameTeamText(o)} busy={s.copying} onPress={() => { void board.sameTeam(o.before!.date, o.date); }} /></View>}
          <Segments value={words ? '' : s.jobId ?? 'all'} onChange={(x) => { fresh(); board.setJob(x === 'all' ? null : x); }}
            options={[...s.jobs.map((j) => ({ value: j.id, label: `${j.name}${sendCount(o, wantKey(j.id, s.shiftId)) ? `  (${sendCount(o, wantKey(j.id, s.shiftId))})` : ''}` })), { value: 'all', label: `Chosen${inShift(s.shiftId) ? `  (${inShift(s.shiftId)})` : ''}` }]} />
          {!closed && <View style={{ flexDirection: 'row', marginVertical: 12 }}><SearchBox value={find} onChange={(x) => { setFind(x); setShown(SHOWN); }} placeholder="Find a person" /></View>}
          {!!o.note && <T style={{ color: colors.warning, fontSize: 14.5, marginBottom: 10 }}>{o.note}</T>}
          <View style={[st.box, closed && { marginTop: 12 }]}>
            {list.map((r, k) => (
              <Pressable key={`${r.key}${r.id}`} accessibilityRole="checkbox" accessibilityState={{ checked: r.on, disabled: r.fixed }} accessibilityLabel={`${r.name}, ${r.job}, ${r.reason}`} disabled={r.fixed} onPress={() => tick(r)}
                style={[st.person, { borderTopWidth: k ? 1 : 0, backgroundColor: r.on ? colors.tint : colors.card, opacity: r.fixed && !r.on ? 0.6 : 1 }]}>
                <Avatar name={r.name} size={40} />
                <View style={{ flex: 1 }}>
                  <T style={{ fontFamily: fontSemi, fontSize: 16 }}>{r.name}</T>
                  <T style={{ color: r.warn ? colors.warning : colors.textSecondary, fontSize: 14 }}>{`${words || !s.jobId ? `${r.job}. ` : ''}${r.reason}${r.kind === 'move' && !r.on ? '. Tap to move' : ''}`}</T>
                </View>
                <Ionicons name={r.on ? 'checkmark-circle' : 'ellipse-outline'} size={28} color={r.on ? colors.main : colors.textSecondary} />
              </Pressable>
            ))}
            {!list.length && <T style={{ color: colors.textSecondary, padding: 16 }}>{board.loading() && !closed ? 'Loading the staff' : words ? 'Nobody with that name.' : s.jobId ? 'Nobody with this job is free then.' : 'Nobody is chosen for this shift yet. Pick a job and tick who goes.'}</T>}
          </View>
          <View style={{ gap: 8 }}>
            {open.length > list.length && <SmallButton kind="quiet" label={`Show ${Math.min(open.length - list.length, 50)} more`} onPress={() => setShown(shown + 50)} />}
            {!!s.jobId && !words && !busy && hidden > 0 && <SmallButton kind="quiet" label={`Show ${hidden} who ${hidden === 1 ? 'is' : 'are'} not free`} onPress={() => { setBusy(true); setShown(open.length + 50); }} />}
            {others.length > 0 && <T style={{ color: colors.textSecondary, fontSize: 14.5 }}>{`Also going, at other times: ${others.map((g) => g.full_name).join(', ')}`}</T>}
            {!c.send && !closed && (o.going?.length ?? 0) > o.off.length && <SmallButton kind="quiet" label="Take everybody off this day" onPress={() => board.nobody()} />}
          </View>
        </View>
      </ScrollView>

      {(label || s.sending) && (
        <View style={[st.bar, { paddingBottom: insets.bottom + 16 }]}>
          {ask > 0 && <T style={{ color: colors.warning, marginBottom: 10 }}>{`${people(ask)} ${ask === 1 ? 'gets' : 'get'} an alert not to come. Press again to do it.`}</T>}
          {!ask && chosenLines(s, o).map((x) => <T key={x} style={{ fontFamily: fontSemi, fontSize: 14.5, color: colors.textSecondary, marginBottom: 8 }}>{x}</T>)}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {ask > 0 && <View style={{ justifyContent: 'center' }}><SmallButton kind="quiet" label="Go back" onPress={() => setAsk(0)} /></View>}
            <Pressable accessibilityRole="button" disabled={s.sending} onPress={press} style={[st.send, ask > 0 && { backgroundColor: colors.warning }]}>
              {s.sending ? <ActivityIndicator color="#FFFFFF" /> : <T style={{ fontFamily: fontHead, fontSize: 18, color: '#FFFFFF' }}>{label!}</T>}
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  box: { backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, overflow: 'hidden', marginBottom: 12 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingHorizontal: 14, paddingVertical: 9, borderTopColor: colors.quiet },
  done: { backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 14 },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20, paddingTop: 14, backgroundColor: colors.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, borderWidth: 1, borderColor: colors.line },
  send: { flex: 1, minHeight: 56, borderRadius: 18, backgroundColor: colors.main, alignItems: 'center', justifyContent: 'center' },
});
