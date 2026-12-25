import { dayGiven, dayNeed, dayOn, dayWants, likeBefore, shiftBegan, wantKey, wantsText, wantsTotal, wouldLose, type DayWants, type JobRole, type ScheduleBoard, type ScheduleHotel, type ShiftTemplate } from '@workforce/api';
import { Segments, SmallButton, T, fontHead, fontSemi } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { WEEKDAY_LONG, WEEKDAY_SHORT, dubaiToday, longDay } from '@workforce/validation';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Chips } from '../lib/chips';

const people = (x: number) => `${x.toLocaleString('en-US')} ${x === 1 ? 'person' : 'people'}`;
const hhmm = (t: string) => t.slice(0, 5);

export function Stepper({ value, label, onChange, disabled }: { value: number; label: string; onChange: (n: number) => void; disabled?: boolean }) {
  const button = (icon: 'remove' | 'add', name: string, to: number, off: boolean) => (
    <Pressable accessibilityRole="button" accessibilityLabel={name} disabled={off} onPress={() => onChange(to)} style={[s.step, { opacity: off ? 0.4 : 1 }]}><Ionicons name={icon} size={20} color={colors.main} /></Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      {button('remove', `One less ${label}`, value - 1, !!disabled || value <= 0)}
      <TextInput accessibilityLabel={`${label}, how many`} editable={!disabled} keyboardType="number-pad" maxLength={3} selectTextOnFocus value={value ? String(value) : ''} placeholder="0" placeholderTextColor={colors.textSecondary}
        onChangeText={(t) => onChange(Math.min(200, Number(t.replace(/\D/g, '')) || 0))} style={s.count} />
      {button('add', `One more ${label}`, value + 1, !!disabled || value >= 200)}
    </View>
  );
}

/** One day at one hotel: the office chooses how many of each job, for each shift. A new day starts empty. */
export function DayStaff({ h, i, board, jobs, shifts, close }: { h: ScheduleHotel; i: number; board: ScheduleBoard; jobs: JobRole[]; shifts: ShiftTemplate[]; close: () => void }) {
  const date = board.date(i);
  const [wants, setWants] = useState<DayWants>(() => dayWants(h, i));
  const [also, setAlso] = useState<number[]>([]);
  const [busy, setBusy] = useState<'save' | 'find' | 'off' | null>(null);
  // People who would lose a duty: asked once, in place of the buttons.
  const [ask, setAsk] = useState<{ text: string; yes: string; go: () => void } | null>(null);
  const started = (x: ShiftTemplate) => shiftBegan(date, x);
  const count = (id: string) => jobs.reduce((a, j) => a + (wants[wantKey(j.id, id)] ?? 0), 0);
  const [shift, setShift] = useState(() => (shifts.find((x) => count(x.id) && !started(x)) ?? shifts.find((x) => count(x.id)) ?? shifts.find((x) => !started(x)) ?? shifts[0])?.id ?? '');
  const now = shifts.find((x) => x.id === shift), closed = !!now && started(now);
  const like = date === dubaiToday() ? null : likeBefore(h, i);
  // Today is left out: part of its work is already done.
  const others = [0, 1, 2, 3, 4, 5, 6].filter((d) => d !== i && !board.over(d) && board.date(d) > dubaiToday());
  const sum = wantsTotal(wants), replaced = also.filter((d) => dayNeed(h, d) > 0).sort();
  const put = (job: string, x: number) => setWants((w) => { const next = { ...w, [wantKey(job, shift)]: x }; if (!x) delete next[wantKey(job, shift)]; return next; });

  const save = async (find: boolean) => {
    const days = [i, ...also].sort();
    setAsk(null); setBusy(find ? 'find' : 'save');
    const ok = await board.setDays(h.id, days, wants);
    setBusy(null);
    if (!ok) return;
    close();
    if (find) router.push({ pathname: '/fill-all', params: { hotel: h.id, name: h.short, from: date, days: String(Math.max(1, days[days.length - 1]! - i + 1)) } });
  };
  const trySave = (find: boolean) => {
    const lose = wouldLose(h, [i, ...also], wants);
    if (!lose) { save(find); return; }
    setAsk({ yes: 'Cancel and tell them', go: () => save(find), text: `${people(lose)} ${lose === 1 ? 'is' : 'are'} planned for work you took away. ${lose === 1 ? 'The duty is' : 'Their duties are'} cancelled, and everyone who was already told gets an alert.` });
  };
  const nobody = () => {
    const given = dayGiven(h, i), told = h.told[i]!, go = () => { close(); board.turnOff(h.id, i); };
    if (!given) { go(); return; }
    setAsk({ go, yes: told ? 'Cancel and tell them' : 'Remove them', text: told ? `${people(told)} already ${told === 1 ? 'has' : 'have'} a duty there on ${longDay(date)}. ${told === 1 ? 'It is' : 'They are'} cancelled and ${told === 1 ? 'the person gets' : 'each person gets'} an alert.` : `${given} ${given === 1 ? 'shift that is' : 'shifts that are'} not sent yet will be removed.` });
  };

  return (
    <View>
      <View style={{ marginBottom: 12 }}><Segments value={shift} onChange={setShift} options={shifts.map((x) => ({ value: x.id, label: `${x.name} ${hhmm(x.start_time)}–${hhmm(x.end_time)}${count(x.id) ? `  (${count(x.id)})` : ''}` }))} /></View>
      <View style={s.box}>
        {jobs.map((j, k) => {
          const x = wants[wantKey(j.id, shift)] ?? 0;
          return (
            <View key={j.id} style={[s.row, { borderTopWidth: k ? 1 : 0, backgroundColor: x ? colors.tint : colors.card }]}>
              <T style={{ fontFamily: fontSemi, fontSize: 16.5, flex: 1 }}>{j.name}</T>
              <Stepper value={x} label={j.name} disabled={closed} onChange={(v) => put(j.id, v)} />
            </View>
          );
        })}
      </View>
      {closed && <T style={{ color: colors.textSecondary, marginBottom: 10 }}>This shift has already started. Change its people on the roster.</T>}
      {!sum && like && <View style={{ marginBottom: 10 }}><SmallButton kind="tint" icon="copy-outline" label={`Use the same as ${like.name} (${wantsTotal(like.wants)})`} onPress={() => setWants(like.wants)} /></View>}
      {others.length > 0 && <Chips label="Same staff also on" options={others.map((d) => ({ value: d, label: `${WEEKDAY_SHORT[d]} ${Number(board.date(d).slice(8))}${dayNeed(h, d) ? ` (${dayNeed(h, d)})` : ''}` }))} value={also} onChange={(d) => setAlso(also.includes(d) ? also.filter((x) => x !== d) : [...also, d])} />}
      <T style={{ marginBottom: 12 }}>{sum ? `${people(sum)}: ${wantsText(wants, jobs, shifts)}` : 'Nobody chosen yet.'}</T>
      {replaced.length > 0 && <T style={{ color: colors.textSecondary, marginTop: -6, marginBottom: 12 }}>This replaces what {replaced.map((d) => WEEKDAY_LONG[d]).join(' and ')} had before.</T>}
      {board.get().error ? <T style={{ color: colors.warning, marginBottom: 10 }}>{board.get().error}</T> : null}
      {ask ? (
        <View style={{ gap: 10 }}>
          <T style={{ color: colors.warning }}>{ask.text}</T>
          <SmallButton label={ask.yes} onPress={ask.go} />
          <SmallButton kind="quiet" label="Go back" onPress={() => setAsk(null)} />
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          <SmallButton icon="flash" label="Save and find people" busy={busy === 'find'} disabled={!sum || !!busy} onPress={() => trySave(true)} />
          <SmallButton kind="tint" label="Save" busy={busy === 'save'} disabled={!sum || !!busy} onPress={() => trySave(false)} />
          {dayOn(h, i) && <SmallButton kind="quiet" label="Nobody this day" disabled={!!busy} onPress={nobody} />}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  box: { backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, overflow: 'hidden', marginBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 16, paddingRight: 10, paddingVertical: 7, borderTopColor: colors.quiet },
  step: { width: 42, height: 42, borderRadius: 14, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  count: { width: 48, height: 44, padding: 0, textAlign: 'center', fontFamily: fontHead, fontSize: 19, color: colors.text },
});
