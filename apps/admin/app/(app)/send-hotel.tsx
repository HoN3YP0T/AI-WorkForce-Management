import { chosenLines, dayList, likeBefore, sendCounts, sendLabel, sendRow, sendTotal, sentText, shortDay, wantKey, wantsTotal, whatsappLink, type FreePerson, type SendBoard, type SendOrder } from '@workforce/api';
import { DarkTitle, DarkTop, Loading, Message, SearchBox, Segments, Sheet, SmallButton, T, fontHead, fontSemi } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { addDays, dubaiToday, isoWeekday, longDay } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stepper } from '../../components/stepper';
import { useSend } from '../../lib/send';

const people = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'person' : 'people'}`;
type At = { key: string; job: string; /** Somebody else in the place of this person. */ out?: { name: string; employee_id: string; duty_id?: string } };

/** One hotel on one day: the shift, the people, send. Type how many and the names fill in by themselves, or choose the names. */
export default function SendHotel() {
  const params = useLocalSearchParams<{ hotel: string; date?: string }>();
  const insets = useSafeAreaInsets();
  const { board, s } = useSend();
  const [at, setAt] = useState<At | null>(null);
  const [ask, setAsk] = useState<number>(0); // this many duties would be cancelled
  useEffect(() => { board.open({ hotelId: params.hotel, date: params.date }); }, [board, params.hotel, params.date]);
  const o = board.now(), h = board.hotel(), today = dubaiToday();
  const back = () => (router.canGoBack() ? router.back() : router.replace('/send'));
  if (!h || !o) return (
    <View style={{ flex: 1, backgroundColor: colors.background }}><DarkTop><DarkTitle title="Send staff" onBack={back} /></DarkTop>{s.error ? <View style={{ padding: 20 }}><Message error={s.error} /></View> : <Loading />}</View>
  );

  const closed = board.began(s.shiftId), c = sendCounts(o), label = sendLabel(o);
  const like = s.date > today && !sendTotal(o) && !o.off.length ? likeBefore(h, isoWeekday(s.date) - 1) : null;
  const inShift = (id: string) => s.jobs.reduce((a, j) => a + (o.wants[wantKey(j.id, id)] ?? 0), 0);
  const others = (o.going ?? []).filter((g) => !g.key && !o.off.includes(g.duty_id));
  const text = o.sent ? dayList(s, o) : '';
  const press = () => { if (c.cancel && !ask) { setAsk(c.cancel); return; } setAsk(0); void board.send(); };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: insets.bottom + 150 }}>
        <DarkTop>
          <DarkTitle title={h.short} sub={longDay(s.date)} onBack={back} />
          <View style={{ marginTop: 14 }}><Segments dark value={s.shiftId} onChange={board.setShift.bind(board)} options={board.shiftsOf(h.id).map((x) => ({ value: x.id, label: `${x.name} ${x.start_time.slice(0, 5)}${inShift(x.id) ? `  (${inShift(x.id)})` : ''}` }))} /></View>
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
                <View style={{ flexDirection: 'row', gap: 8 }}>{[1, 2, 3].map((x) => addDays(s.date, x)).map((d) => <View key={d} style={{ flex: 1 }}><SmallButton kind="quiet" label={shortDay(d, today)} onPress={() => { void board.same(d); }} /></View>)}</View>
              </>}
            </View>
          )}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 }}>
            <T style={{ fontFamily: fontHead, fontSize: 18, flex: 1 }}>People</T>
            {like && <SmallButton kind="tint" icon="copy-outline" label={`Same as ${like.name} (${wantsTotal(like.wants)})`} onPress={() => board.like()} />}
          </View>
          {closed && <T style={{ color: colors.textSecondary, marginBottom: 10 }}>This shift has already started. Change its people on the roster.</T>}
          <View style={st.box}>
            {s.jobs.map((j, k) => {
              const key = wantKey(j.id, s.shiftId), r = sendRow(o, key), gone = (o.going ?? []).filter((g) => g.key === key && o.off.includes(g.duty_id));
              return (
                <View key={j.id} style={[st.job, { borderTopWidth: k ? 1 : 0 }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <View style={{ flex: 1 }}>
                      <T style={{ fontFamily: r.want ? fontHead : fontSemi, fontSize: 17, color: r.want ? colors.text : colors.textSecondary }}>{j.name}</T>
                      {!closed && !!o.going && <Pressable accessibilityRole="button" accessibilityLabel={`Choose names, ${j.name}`} hitSlop={8} onPress={() => setAt({ key, job: j.name })}><T style={{ fontFamily: fontSemi, fontSize: 14, color: colors.main }}>Choose names</T></Pressable>}
                    </View>
                    <Stepper value={r.want} label={j.name} disabled={closed || !o.going} onChange={(n) => board.setCount(j.id, n)} />
                  </View>
                  {(r.stay.length > 0 || r.picked.length > 0 || gone.length > 0) && (
                    <View style={st.names}>
                      {r.stay.map((g) => <Name key={g.duty_id} name={g.full_name} told={g.status !== 'draft'} disabled={closed} onPress={() => setAt({ key, job: j.name, out: { name: g.full_name, employee_id: g.employee_id, duty_id: g.duty_id } })} />)}
                      {r.picked.map((x) => <Name key={x.employee_id} name={x.full_name} onPress={() => setAt({ key, job: j.name, out: { name: x.full_name, employee_id: x.employee_id } })} />)}
                      {gone.map((g) => <T key={g.duty_id} style={{ color: colors.warning, fontSize: 14.5, textDecorationLine: 'line-through', padding: 6 }}>{g.full_name}</T>)}
                    </View>
                  )}
                  {r.looking ? <T style={{ color: colors.textSecondary, fontSize: 14.5, marginTop: 6 }}>{`Finding ${people(r.missing)}`}</T> : r.missing > 0 && !closed && (
                    <View style={{ marginTop: 6, gap: 8, alignItems: 'flex-start' }}>
                      <T style={{ color: colors.warning, fontSize: 14.5 }}>{`${r.missing} more needed, nobody else is free.`}</T>
                      {r.movable.length > 0 && <SmallButton kind="tint" label={`Move ${Math.min(r.missing, r.movable.length)} from another hotel`} onPress={() => board.moveHere(key)} />}
                    </View>
                  )}
                </View>
              );
            })}
          </View>
          {others.length > 0 && <T style={{ color: colors.textSecondary, fontSize: 14.5, marginBottom: 10 }}>{`Also going, at other times: ${others.map((g) => g.full_name).join(', ')}`}</T>}
          {!c.send && !closed && (o.going?.length ?? 0) > o.off.length && <SmallButton kind="quiet" label="Take everybody off this day" onPress={() => board.nobody()} />}
        </View>
      </ScrollView>

      {(label || c.looking || s.sending) && (
        <View style={[st.bar, { paddingBottom: insets.bottom + 16 }]}>
          {ask > 0 && <T style={{ color: colors.warning, marginBottom: 10 }}>{`${people(ask)} ${ask === 1 ? 'gets' : 'get'} an alert not to come. Press again to do it.`}</T>}
          {!ask && chosenLines(s, o).map((x) => <T key={x} style={{ fontFamily: fontSemi, fontSize: 14.5, color: colors.textSecondary, marginBottom: 8 }}>{x}</T>)}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {ask > 0 && <View style={{ justifyContent: 'center' }}><SmallButton kind="quiet" label="Go back" onPress={() => setAsk(0)} /></View>}
            <Pressable accessibilityRole="button" disabled={s.sending || c.looking} onPress={press} style={[st.send, ask > 0 && { backgroundColor: colors.warning }, c.looking && !s.sending ? { backgroundColor: colors.disabled } : null]}>
              {s.sending ? <ActivityIndicator color="#FFFFFF" /> : <T style={{ fontFamily: fontHead, fontSize: 18, color: c.looking ? colors.textSecondary : '#FFFFFF' }}>{c.looking ? 'Finding people…' : label!}</T>}
            </Pressable>
          </View>
        </View>
      )}
      <Sheet open={!!at} onClose={() => setAt(null)} title={at?.out ? `Instead of ${at.out.name}` : at?.job ?? ''} sub={at?.out ? 'The best free people first' : 'Tap everybody who goes'}>
        {at && <Choose key={`${at.key}${at.out?.employee_id ?? ''}`} board={board} o={o} at={at} onDone={() => setAt(null)} />}
      </Sheet>
    </View>
  );
}

function Name({ name, told, disabled, onPress }: { name: string; told?: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${name}${told ? ', told' : ''}. Choose somebody else`} disabled={disabled} onPress={onPress} style={[st.name, { backgroundColor: told ? colors.quiet : colors.tint }]}>
      {told && <Ionicons name="checkmark" size={14} color={colors.good} />}
      <T style={{ fontFamily: fontSemi, fontSize: 14.5, color: told ? colors.text : colors.main }}>{name}</T>
    </Pressable>
  );
}

const SHOWN = 20;
/** The people for one job, best first: tap as many as you like, or take somebody else for one person. */
function Choose({ board, o, at, onDone }: { board: SendBoard; o: SendOrder; at: At; onDone: () => void }) {
  const [list, setList] = useState<FreePerson[] | null>(null);
  const [find, setFind] = useState('');
  useEffect(() => { let on = true; board.choices(at.key).then((x) => on && setList(x)).catch(() => on && setList([])); return () => { on = false; }; }, [board, at.key]);
  if (!list) return <ActivityIndicator color={colors.main} style={{ paddingVertical: 40 }} />;
  const words = find.toLowerCase().split(/\s+/).filter(Boolean), out = at.out;
  const mine = new Set((o.picked[at.key] ?? []).map((p) => p.employee_id));
  const all = list.filter((p) => (!out || !mine.has(p.employee_id)) && words.every((w) => `${p.full_name} ${p.staff_no}`.toLowerCase().includes(w)));
  return (
    <View>
      {list.length > 6 && <View style={{ flexDirection: 'row', marginBottom: 12 }}><SearchBox value={find} onChange={setFind} placeholder="Find a person" /></View>}
      <View style={{ marginBottom: 12 }}>{out ? <SmallButton kind="quiet" label={`Only take ${out.name} off`} onPress={() => { board.drop(at.key, out); onDone(); }} /> : <SmallButton label={mine.size ? `Done, ${people(mine.size)}` : 'Done'} onPress={onDone} />}</View>
      <View style={st.box}>
        {all.slice(0, SHOWN).map((p, k) => {
          const on = mine.has(p.employee_id);
          return (
            <Pressable key={p.employee_id} accessibilityRole={out ? 'button' : 'checkbox'} accessibilityState={out ? undefined : { checked: on }} accessibilityLabel={`${p.full_name}, ${p.reason}`}
              onPress={() => { if (out) { board.swap(at.key, out, p); onDone(); } else if (on) board.drop(at.key, p); else board.add(at.key, p); }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderTopWidth: k ? 1 : 0, borderTopColor: colors.quiet, backgroundColor: on ? colors.tint : colors.card }}>
              <View style={{ flex: 1 }}>
                <T style={{ fontFamily: fontSemi, fontSize: 16 }}>{p.full_name}</T>
                <T style={{ color: p.kind === 'move' ? colors.warning : colors.textSecondary, fontSize: 14 }}>{p.reason}</T>
              </View>
              {!out && <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={on ? colors.main : colors.textSecondary} />}
            </Pressable>
          );
        })}
        {!all.length && <T style={{ color: colors.textSecondary, padding: 14 }}>{words.length ? 'Nobody free with that name.' : 'Nobody else is free then.'}</T>}
      </View>
      {all.length > SHOWN && <T style={{ color: colors.textSecondary, fontSize: 14.5 }}>{`${all.length - SHOWN} more are free. Type a name to find them.`}</T>}
    </View>
  );
}

const st = StyleSheet.create({
  box: { backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, overflow: 'hidden', marginBottom: 12 },
  job: { paddingLeft: 16, paddingRight: 10, paddingVertical: 9, borderTopColor: colors.quiet },
  names: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8, marginBottom: 4 },
  name: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36, paddingHorizontal: 12, borderRadius: 18 },
  done: { backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 14 },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20, paddingTop: 14, backgroundColor: colors.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, borderWidth: 1, borderColor: colors.line },
  send: { flex: 1, minHeight: 56, borderRadius: 18, backgroundColor: colors.main, alignItems: 'center', justifyContent: 'center' },
});
