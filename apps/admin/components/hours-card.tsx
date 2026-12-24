import { hoursCheck, signOffAll, usePlannedEnd as setPlannedEnd, type HoursCheck, type HoursItem } from '@workforce/api';
import { Message, Sheet, SmallButton, T, fontHead, fontSemi, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiTime, formatDate, isoWeekday } from '@workforce/validation';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { ClockForThem } from './clock-for-them';

const n = (x: number) => x.toLocaleString('en-US');
const short = (d: string) => formatDate(d).replace(/ \d{4}$/, '');
const day = (d: string) => `${WEEKDAY_SHORT[isoWeekday(d) - 1]} ${short(d)}`;
const FEW = 5;

/** Everyone's hours up to yesterday: how many are right, the few that are not, and one button to sign off. */
export function HoursCard({ fixer, onChanged }: { fixer: boolean; onChanged: () => void }) {
  const [c, setC] = useState<HoursCheck | null>(null);
  const [fixing, setFixing] = useState<HoursItem | null>(null);
  const [asking, setAsking] = useState(false);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const load = useCallback(() => hoursCheck(supabase()).then(setC), []);
  useFocusEffect(useCallback(() => { load().catch((e) => setError(e.message)); }, [load]));
  if (!c) return error ? <Message error={error} /> : null;

  const to = short(c.to);
  const open = c.no_clock_out;
  const act = async (name: string, fn: () => Promise<string>) => {
    setBusy(name); setError(null); setOk(null);
    try { const text = await fn(); setOk(text); await load(); onChanged(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null); setAsking(false);
  };
  const planned = () => act('planned', async () => {
    const r = await setPlannedEnd(supabase(), open.map((x) => x.duty_id));
    if (r.failed.length) throw new Error(`${r.done} done. ${r.failed.map((f) => `${f.name}: ${f.reason}`).join('; ')}`);
    return `Used the planned end time for ${r.done} ${r.done === 1 ? 'person' : 'people'}.`;
  });
  const sign = () => act('sign', async () => {
    const r = await signOffAll(supabase(), c.to);
    if (r.left.length) throw new Error(`Not ready: ${r.left.map((x) => `${x.hotel} (${x.reason})`).join('; ')}`);
    return `Hours are signed off up to ${to} for all ${n(c.people)} people.`;
  });

  if (c.duties === 0) return <Message error={error} ok={ok ?? `Everyone's hours are signed off up to ${to}.`} />;
  return (
    <>
      <View style={{ backgroundColor: colors.card, borderRadius: 24, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 14 }}>
        <T style={{ fontFamily: fontHead, fontSize: 19 }}>{`Hours up to ${to}`}</T>
        <T style={{ fontSize: 15, marginTop: 4 }}>{`${n(c.right)} of ${n(c.duties)} shifts are right, for ${n(c.people)} people.`}</T>
        {open.length > 0 && <T style={{ fontFamily: fontSemi, fontSize: 15, color: colors.warning, marginTop: 2 }}>{`${n(open.length)} ${open.length === 1 ? 'person' : 'people'} forgot to clock out.`}</T>}
        {c.absent.length > 0 && <T style={{ color: colors.textSecondary, fontSize: 14, marginTop: 2 }}>{`${n(c.absent.length)} did not come and ${c.absent.length === 1 ? 'is' : 'are'} not paid for that day.`}</T>}
        {error || ok ? <View style={{ marginTop: 10 }}><Message error={error} ok={ok} /></View> : null}
        {(all ? open : open.slice(0, FEW)).map((x) => (
          <View key={x.duty_id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, borderTopColor: colors.quiet, paddingTop: 10, marginTop: 10 }}>
            <View style={{ flex: 1 }}>
              <T style={{ fontFamily: fontSemi, fontSize: 15.5 }}>{x.full_name}</T>
              <T style={{ color: colors.textSecondary, fontSize: 14 }}>{`${x.hotel}, ${day(x.work_date)}`}</T>
              <T style={{ color: colors.textSecondary, fontSize: 14 }}>{`In ${x.clock_in_at ? dubaiTime(x.clock_in_at) : '-'}, planned end ${dubaiTime(x.ends_at)}${x.ends_at.slice(0, 10) !== x.starts_at.slice(0, 10) ? ` on ${WEEKDAY_SHORT[isoWeekday(addDays(x.work_date, 1)) - 1]}` : ''}`}</T>
            </View>
            {fixer && <SmallButton kind="quiet" label="Other time" onPress={() => setFixing(x)} />}
          </View>
        ))}
        {open.length > FEW && <View style={{ marginTop: 10 }}><SmallButton kind="quiet" label={all ? 'Show fewer' : `Show all ${n(open.length)}`} onPress={() => setAll(!all)} /></View>}
        {fixer && (
          <View style={{ marginTop: 14 }}>
            {open.length > 0
              ? <SmallButton icon="time" label={open.length === 1 ? 'Use the planned end time' : `Use the planned end time for all ${n(open.length)}`} busy={busy === 'planned'} disabled={!!busy} onPress={planned} />
              : <SmallButton icon="checkmark-done" label="Sign off everyone" disabled={!!busy} onPress={() => { setOk(null); setAsking(true); }} />}
          </View>
        )}
      </View>
      <Sheet open={asking} onClose={() => setAsking(false)} title={`Sign off ${n(c.people)} people?`} sub={`Every hotel, every day up to ${to}. After this, those days can no longer be corrected here.`}>
        <SmallButton label="Sign off everyone" busy={busy === 'sign'} onPress={sign} />
      </Sheet>
      <Sheet open={!!fixing} onClose={() => setFixing(null)} title={fixing?.full_name ?? ''} sub={fixing ? `${fixing.hotel}, ${day(fixing.work_date)}` : ''}>
        {fixing && <ClockForThem dutyId={fixing.duty_id} name={fixing.full_name} field="clock_out_at" dutyStartsAt={fixing.starts_at}
          onDone={(text) => { setFixing(null); setOk(text); load().catch(() => {}); onChanged(); }} onCancel={() => setFixing(null)} />}
      </Sheet>
    </>
  );
}
