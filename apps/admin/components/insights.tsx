import { attendanceTrend, insightCards, usePlannedEnd as setPlannedEnd, type HomeInsights, type InsightCard, type InsightTone } from '@workforce/api';
import { Avatar, IconButton, Message, SectionLabel, Sheet, SmallButton, T, fontBig, fontHead, fontSemi, supabase, useAuth } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors, hues, type Hue } from '@workforce/tokens';
import { WEEKDAY_SHORT, isoWeekday, longDay } from '@workforce/validation';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { callPhone } from './replace-sheet';

const HUE: Record<InsightTone, Hue> = { call: 'coral', care: 'sun', info: 'blue', good: 'green', money: 'violet' };
const SHOW = 4;

/** What is easy to miss in a large team. Tap one for the people or hotels behind it and the one thing to do about it. */
export function Insights({ x, onDone }: { x: HomeInsights; onDone: (text: string) => void }) {
  const { profile } = useAuth();
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<InsightCard | null>(null);
  const cards = useMemo(() => insightCards(x), [x]);
  if (!cards.length) return null;
  const shown = all ? cards : cards.slice(0, SHOW);
  return (
    <>
      <SectionLabel>Worth knowing</SectionLabel>
      <View style={s.grid}>
        {shown.map((c) => {
          const hue = hues[HUE[c.tone]];
          return (
            <Pressable key={c.key} accessibilityRole="button" accessibilityLabel={`${c.big} ${c.title}`} onPress={() => setOpen(c)} style={[s.tile, { backgroundColor: hue.soft }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <T style={{ fontFamily: fontBig, fontSize: c.big.length > 7 ? 24 : 34, lineHeight: 38, letterSpacing: -1, color: hue.ink }}>{c.big}</T>
                <Ionicons name="chevron-forward" size={17} color={hue.ink} />
              </View>
              <T style={{ fontFamily: fontSemi, fontSize: 14.5, lineHeight: 19, marginTop: 3 }}>{c.title}</T>
            </Pressable>
          );
        })}
      </View>
      {cards.length > SHOW && (
        <Pressable accessibilityRole="button" onPress={() => setAll(!all)} style={s.more}><T style={{ fontFamily: fontSemi, color: colors.main }}>{all ? 'Show fewer' : `Show ${cards.length - SHOW} more`}</T></Pressable>
      )}
      {open && <InsightSheet c={open} fills={!!profile && ['owner', 'operations'].includes(profile.role)} onClose={() => setOpen(null)} onDone={(text) => { setOpen(null); onDone(text); }} />}
    </>
  );
}

function InsightSheet({ c, fills, onClose, onDone }: { c: InsightCard; fills: boolean; onClose: () => void; onDone: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const kind = c.act?.kind;
  const act = async () => {
    if (kind === 'planned_end') {
      setBusy(true); setError(null);
      try {
        const r = await setPlannedEnd(supabase(), c.ids);
        if (r.failed.length) setError(`${r.failed[0]!.name}: ${r.failed[0]!.reason}`);
        else onDone(`The planned end is used for ${r.done} ${r.done === 1 ? 'shift' : 'shifts'}.`);
      } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
      return setBusy(false);
    }
    onClose();
    if (kind === 'fill') router.push({ pathname: '/fill-all', params: { days: '7' } });
    if (kind === 'duty') router.push({ pathname: '/give-many', params: { ids: c.ids.join(',') } });
    if (kind === 'message') router.push({ pathname: '/message-group', params: { ids: c.ids.join(','), title: c.message?.title ?? '', body: c.message?.body ?? '' } });
    if (kind === 'invoices') router.push('/payroll');
  };
  // Invoices are on the website only; from the phone the salaries of the month are the useful half.
  const label = kind === 'invoices' ? 'Open salaries' : c.act?.label;
  return (
    <Sheet open onClose={onClose} title={`${c.big} ${c.title}`} sub={c.note || undefined}>
      <Message error={error} />
      {kind && kind !== 'who' && label ? <View style={{ marginBottom: 14 }}><SmallButton label={label} busy={busy} onPress={act} /></View> : null}
      {c.bars.map((b) => (
        <Pressable key={b.id} accessibilityRole="button" disabled={!fills} onPress={() => { onClose(); router.push({ pathname: '/fill-all', params: { days: '7', hotel: b.id, name: b.label } }); }} style={s.line}>
          <T style={{ flex: 1, fontFamily: fontSemi }}>{b.label}</T>
          <View style={{ width: 96, height: 9 }}><View style={{ width: `${(b.n / c.bars[0]!.n) * 100}%`, height: 9, borderRadius: 5, backgroundColor: colors.accent }} /></View>
          <T style={{ fontFamily: fontSemi, width: 34, textAlign: 'right' }}>{String(b.n)}</T>
          {fills ? <Ionicons name="chevron-forward" size={17} color={colors.textSecondary} /> : null}
        </Pressable>
      ))}
      {c.who.map((w) => (
        <View key={w.key} style={s.line}>
          <Pressable accessibilityRole="button" onPress={() => { onClose(); router.push(`/staff/${w.employee_id}`); }} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Avatar name={w.name} size={40} />
            <View style={{ flex: 1 }}>
              <T style={{ fontFamily: fontSemi, fontSize: 16 }}>{w.name}</T>
              <T style={{ color: colors.textSecondary, fontSize: 14 }}>{w.sub}</T>
              <T style={{ fontFamily: fontSemi, fontSize: 14 }}>{w.value}</T>
            </View>
          </Pressable>
          <IconButton icon="call-outline" label={`Call ${w.name}`} onPress={() => callPhone(w.phone)} size={42} />
        </View>
      ))}
    </Sheet>
  );
}

/** Late and missing for each of the last 14 days and today, against what is usual here. Tap a day for its numbers. */
export function TrendCard({ x }: { x: HomeInsights }) {
  const t = useMemo(() => attendanceTrend(x), [x]);
  const last = t.days.length - 1;
  const [at, setAt] = useState(last);
  const top = Math.max(4, ...t.days.map((d) => d.pct), t.usual ?? 0) * 1.08;
  const d = t.days[at]!;
  return (
    <View style={s.card}>
      <T style={{ fontFamily: fontHead, fontSize: 19 }}>{t.title}</T>
      <T style={{ color: colors.textSecondary, fontSize: 14.5, marginTop: 3 }}>{`${t.sub} ${t.hotels}`}</T>
      <View style={{ height: 104, marginTop: 14, flexDirection: 'row', borderBottomWidth: 1.5, borderColor: colors.line }}>
        {t.days.map((y, i) => (
          <Pressable key={y.date} accessibilityRole="button" accessibilityState={{ selected: at === i }} accessibilityLabel={`${longDay(y.date)}: ${y.late} late and ${y.gone} missing of ${y.due}`}
            onPress={() => setAt(i)} style={{ flex: 1, justifyContent: 'flex-end', paddingHorizontal: 2, gap: 2, borderTopLeftRadius: 7, borderTopRightRadius: 7, backgroundColor: at === i ? colors.quiet : 'transparent' }}>
            {y.gonePct > 0 ? <View style={{ height: `${(y.gonePct / top) * 100}%`, minHeight: 2, backgroundColor: colors.accent, borderTopLeftRadius: 4, borderTopRightRadius: 4 }} /> : null}
            {y.latePct > 0 ? <View style={{ height: `${(y.latePct / top) * 100}%`, minHeight: 2, backgroundColor: colors.late, borderTopLeftRadius: y.gonePct > 0 ? 0 : 4, borderTopRightRadius: y.gonePct > 0 ? 0 : 4 }} /> : null}
          </Pressable>
        ))}
        {t.usual !== null ? <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: `${(t.usual / top) * 100}%`, borderTopWidth: 1.5, borderStyle: 'dashed', borderColor: colors.textSecondary }}>
          <T style={{ position: 'absolute', right: 0, bottom: 3, fontSize: 11, lineHeight: 13, color: colors.textSecondary, backgroundColor: colors.card, paddingLeft: 4 }}>{`Usual ${t.usual}%`}</T>
        </View> : null}
      </View>
      <View style={{ flexDirection: 'row', marginTop: 5 }}>
        {t.days.map((y, i) => <T key={y.date} style={{ flex: 1, textAlign: 'center', fontSize: 11, color: i === at ? colors.text : colors.textSecondary, fontFamily: i === at ? fontSemi : undefined }}>{WEEKDAY_SHORT[isoWeekday(y.date) - 1]!.slice(0, 2)}</T>)}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 3, marginTop: 9 }}>
        <T style={{ fontFamily: fontSemi, fontSize: 14.5 }}>{at === last ? 'Today' : longDay(d.date)}</T>
        <Key color={colors.late} text={`${d.late} late`} /><Key color={colors.accent} text={`${d.gone} missing`} />
        <T style={{ fontSize: 14 }}>{`of ${d.due.toLocaleString('en-US')}`}</T>
      </View>
      <View style={{ marginTop: 12 }}><SmallButton kind="quiet" label={at === last ? 'Open attendance' : 'Open this day'} onPress={() => router.push({ pathname: '/attendance', params: { date: d.date } })} /></View>
    </View>
  );
}
function Key({ color, text }: { color: string; text: string }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: color }} /><T style={{ fontSize: 14 }}>{text}</T></View>;
}

const s = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 10 },
  tile: { width: '47%', flexGrow: 1, borderRadius: 22, padding: 14, minHeight: 116 },
  more: { minHeight: 46, borderRadius: 16, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 9, borderTopWidth: 1, borderColor: colors.line },
  card: { backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 10 },
});
