import { monthName, myDuties, type MyDuty } from '@workforce/api';
import { Button, Card, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiTime, dubaiToday, formatDate, isoWeekday } from '@workforce/validation';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { firstOfMonth, lastOfMonth, shiftMonth } from '../../lib/month';

/** The month at a glance: days with a duty, days off, and the duty for the day you tap. */
export default function DutyCalendar() {
  const today = dubaiToday();
  const [month, setMonth] = useState(firstOfMonth());
  const [duties, setDuties] = useState<MyDuty[]>([]);
  const [day, setDay] = useState(today);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { myDuties(supabase(), month, lastOfMonth(month)).then(setDuties).catch((e) => setError(e.message)); }, [month]);
  const byDay = new Map<string, MyDuty[]>();
  for (const d of duties.filter((x) => x.status !== 'cancelled')) byDay.set(d.work_date, [...(byDay.get(d.work_date) ?? []), d]);
  const lead = isoWeekday(month) - 1;
  const n = Number(lastOfMonth(month).slice(8));
  const cells: (string | null)[] = [...Array.from({ length: lead }, () => null), ...Array.from({ length: n }, (_, i) => addDays(month, i))];
  while (cells.length % 7) cells.push(null);
  const work = [...byDay.keys()].length;
  const picked = byDay.get(day) ?? [];
  return (
    <Screen>
      <Title sub={`${work} duty days`}>{monthName(month)}</Title>
      <View style={{ flexDirection: 'row', gap: 10, marginBottom: 8 }}>
        <View style={{ flex: 1 }}><Button label="‹ Earlier" kind="plain" onPress={() => setMonth(shiftMonth(month, -1))} /></View>
        <View style={{ flex: 1 }}><Button label="Later ›" kind="plain" onPress={() => setMonth(shiftMonth(month, 1))} /></View>
      </View>
      <Message error={error} />
      <Card>
        <View style={{ flexDirection: 'row' }}>
          {WEEKDAY_SHORT.map((w) => <T key={w} style={{ flex: 1, textAlign: 'center', color: colors.textSecondary, fontSize: 13 }}>{w}</T>)}
        </View>
        {Array.from({ length: cells.length / 7 }, (_, r) => (
          <View key={r} style={{ flexDirection: 'row' }}>
            {cells.slice(r * 7, r * 7 + 7).map((c, i) => {
              const has = c ? byDay.has(c) : false;
              const on = c === day;
              return (
                <Pressable key={i} disabled={!c} onPress={() => c && setDay(c)} accessibilityRole="button"
                  style={{ flex: 1, aspectRatio: 1, margin: 2, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
                    backgroundColor: on ? colors.main : has ? colors.highlight : 'transparent', borderWidth: c === today ? 2 : 0, borderColor: colors.main }}>
                  {c ? <T style={{ fontWeight: '600', color: on ? '#FFFFFF' : colors.text }}>{String(Number(c.slice(8)))}</T> : null}
                </Pressable>
              );
            })}
          </View>
        ))}
        <T style={{ color: colors.textSecondary, marginTop: 8 }}>Green: a duty. Empty: day off.</T>
      </Card>
      <Card>
        <T style={{ fontWeight: '700', fontSize: 18 }}>{formatDate(day)}</T>
        {picked.map((d) => (
          <Pressable key={d.id} accessibilityRole="button" onPress={() => router.push(`/duty/${d.id}`)} style={{ paddingVertical: 8 }}>
            <T style={{ fontSize: 17, fontWeight: '600' }}>{`${dubaiTime(d.starts_at)} to ${dubaiTime(d.ends_at)}, ${d.hotel_short}`}</T>
            <T style={{ color: colors.textSecondary }}>{[d.department, d.pickup_time ? `pickup ${d.pickup_time}` : ''].filter(Boolean).join(' · ')}</T>
          </Pressable>
        ))}
        {picked.length === 0 && <T style={{ color: colors.textSecondary }}>Day off.</T>}
      </Card>
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
