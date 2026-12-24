import { reportDuty, takeBackReport, type DutyReport, type MyDuty, type ReportKind } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Input, Message, Segments, Sheet, SmallButton, T, fontSemi, supabase } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { dubaiTime } from '@workforce/validation';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

const t = strings('en');

/** You can say you are late from 12 hours before the start; the database checks the same. */
export const canSayLate = (d: MyDuty) => !d.clock_in_at && new Date(d.ends_at).getTime() > Date.now() && new Date(d.starts_at).getTime() - Date.now() < 12 * 3600_000;
export const canSayCannotCome = (d: MyDuty) => !d.clock_in_at && new Date(d.ends_at).getTime() > Date.now();

/** Two taps to tell the office early: how late, or that you cannot come. */
export function TellOffice({ duty, kind, onClose, onDone }: { duty: MyDuty | null; kind: ReportKind | null; onClose: () => void; onDone: () => void }) {
  const [minutes, setMinutes] = useState(30);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setNote(''); setMinutes(30); setError(null); }, [duty?.id, kind]);
  if (!duty || !kind) return null;
  const late = kind === 'late';
  const send = async () => {
    setBusy(true); setError(null);
    try { await reportDuty(supabase(), duty.id, kind, late ? minutes : undefined, note.trim()); onDone(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  return (
    <Sheet open onClose={onClose} title={late ? t.howLate : t.cantCome} sub={`${duty.hotel_name}, ${dubaiTime(duty.starts_at)} – ${dubaiTime(duty.ends_at)}`}>
      {late ? <Segments value={minutes} onChange={setMinutes} options={[15, 30, 45, 60, 90, 120].map((n) => ({ value: n, label: t.minutes(n) }))} /> : <T style={{ color: colors.textSecondary }}>{t.cantComeNote}</T>}
      <T style={{ fontFamily: fontSemi, marginTop: 18, marginBottom: 10 }}>{t.why}</T>
      <Segments value={note} onChange={(v) => setNote(v === note ? '' : v)} options={(late ? t.whyLate : t.whyCannot).map((x) => ({ value: x, label: x }))} />
      <View style={{ height: 14 }} />
      <Input label={t.note} value={note} onChangeText={setNote} maxLength={300} />
      <Message error={error} />
      <SmallButton label={t.tellOffice} busy={busy} onPress={send} />
    </Sheet>
  );
}

/** What you already told the office about a duty, with a way back. */
export function ToldOffice({ report, onChange }: { report: DutyReport; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.warningSoft, borderRadius: 20, padding: 14 }}>
      <Ionicons name={report.kind === 'late' ? 'time' : 'close-circle'} size={22} color={colors.warning} />
      <View style={{ flex: 1 }}>
        <T style={{ fontFamily: fontSemi, fontSize: 15 }}>{report.kind === 'late' ? t.toldLate(t.minutes(report.minutes ?? 0)) : t.toldCannot}</T>
        {report.note ? <T style={{ color: colors.textSecondary, fontSize: 14 }}>{report.note}</T> : null}
      </View>
      <SmallButton kind="quiet" label={t.takeBack} busy={busy} onPress={async () => { setBusy(true); await takeBackReport(supabase(), report.duty_id).catch(() => {}); setBusy(false); onChange(); }} />
    </View>
  );
}
