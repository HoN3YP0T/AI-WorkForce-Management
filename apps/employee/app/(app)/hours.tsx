import { STATE_LABELS, monthName, myAttendance, type MyAttendance } from '@workforce/api';
import { Button, Card, Loading, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { dubaiTime, formatDate, minutesText } from '@workforce/validation';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { firstOfMonth, lastOfMonth, shiftMonth } from '../../lib/month';

/** My hours: what I worked this month, overtime, late days, and every clock-in and clock-out. */
export default function Hours() {
  const [month, setMonth] = useState(firstOfMonth());
  const [rows, setRows] = useState<MyAttendance[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setRows(null); myAttendance(supabase(), month, lastOfMonth(month)).then(setRows).catch((e) => setError(e.message)); }, [month]);
  const worked = (rows ?? []).reduce((n, r) => n + (r.worked_minutes ?? 0), 0);
  const ot = (rows ?? []).reduce((n, r) => n + (r.overtime_minutes ?? 0), 0);
  const days = (rows ?? []).filter((r) => (r.worked_minutes ?? 0) > 0).length;
  const late = (rows ?? []).filter((r) => r.state === 'late' || r.late_minutes > 0).length;
  const now = firstOfMonth();
  return (
    <Screen>
      <Title sub={monthName(month)}>My hours</Title>
      <View style={{ flexDirection: 'row', gap: 10, marginBottom: 8 }}>
        <View style={{ flex: 1 }}><Button label="‹ Earlier" kind="plain" onPress={() => setMonth(shiftMonth(month, -1))} /></View>
        <View style={{ flex: 1 }}><Button label="Later ›" kind="plain" disabled={month >= now} onPress={() => setMonth(shiftMonth(month, 1))} /></View>
      </View>
      <Message error={error} />
      {!rows ? <Loading /> : (
        <>
          <Card dark>
            <T style={{ color: colors.highlight, fontWeight: '600' }}>{`${days} days worked`}</T>
            <T style={{ color: '#FFFFFF', fontSize: 34, fontWeight: '700' }}>{minutesText(worked)}</T>
            <T style={{ color: '#FFFFFF' }}>{`Overtime ${minutesText(ot)} · Late ${late} ${late === 1 ? 'time' : 'times'}`}</T>
          </Card>
          {rows.map((r) => (
            <Card key={r.id}>
              <View style={{ flexDirection: 'row' }}>
                <T style={{ flex: 1, fontWeight: '600', fontSize: 17 }}>{formatDate(r.work_date)}</T>
                <T style={{ color: r.state === 'late' || r.state === 'absent' ? colors.warning : colors.textSecondary, fontWeight: '600' }}>{STATE_LABELS[r.state]}</T>
              </View>
              <T style={{ color: colors.textSecondary }}>
                {[r.hotels?.short_name, r.clock_in_at ? `in ${dubaiTime(r.clock_in_at)}` : '', r.clock_out_at ? `out ${dubaiTime(r.clock_out_at)}` : '',
                  r.worked_minutes ? minutesText(r.worked_minutes) : '', r.overtime_minutes ? `overtime ${minutesText(r.overtime_minutes)}` : '',
                  r.late_minutes > 0 ? `${r.late_minutes} min late` : ''].filter(Boolean).join(' · ')}
              </T>
            </Card>
          ))}
          {rows.length === 0 && <T style={{ color: colors.textSecondary, marginBottom: 12 }}>No clock-ins this month yet.</T>}
          <T style={{ color: colors.textSecondary, marginBottom: 12 }}>Something wrong? Ask to fix a time from the duty, or message the office.</T>
        </>
      )}
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
