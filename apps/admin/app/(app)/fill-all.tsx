import { autoFillApply, autoFillPlan, offerOpenPlaces, type FillItem, type FillPlan } from '@workforce/api';
import { DarkTitle, DarkTop, Message, SearchBox, Segments, SmallButton, T, Tick, fontHead, fontSemi, onDark, supabase } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiTime, dubaiToday, isoWeekday, longDay, rangeText } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const key = (x: FillItem) => `${x.post_id}|${x.work_date}|${x.employee_id}`;
const people = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'person' : 'people'}`;

/** Fill every empty place at once: the system proposes, you look it over, then send. */
export default function FillAll() {
  const params = useLocalSearchParams<{ days?: string; hotel?: string; name?: string; from?: string }>();
  const insets = useSafeAreaInsets();
  const [days, setDays] = useState(Number(params.days) || 7);
  const [plan, setPlan] = useState<FillPlan | null>(null);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(params.hotel ?? null);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<'send' | 'draft' | 'offer' | null>(null);
  const [done, setDone] = useState<{ title: string; note: string; failed: string[] } | null>(null);
  const [at, setAt] = useState(0); // how many of a long list are done
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const from = params.from ?? dubaiToday(); // the weekly schedule opens this for the rest of its week
  const to = addDays(from, days - 1);

  const load = useCallback(async () => {
    setPlan(null); setOff(new Set()); setError(null);
    setPlan(await autoFillPlan(supabase(), from, to, params.hotel || undefined));
  }, [from, to, params.hotel]);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);

  const groups = useMemo(() => {
    const by = new Map<string, { id: string; name: string; items: FillItem[]; left: number }>();
    const at = (id: string, name: string) => { if (!by.has(id)) by.set(id, { id, name, items: [], left: 0 }); return by.get(id)!; };
    plan?.items.forEach((x) => at(x.hotel_id, x.hotel_short).items.push(x));
    plan?.left.forEach((x) => { at(x.hotel_id, x.hotel_short).left += x.missing; });
    return [...by.values()].sort((a, b) => b.items.length + b.left - a.items.length - a.left || a.name.localeCompare(b.name));
  }, [plan]);
  const chosen = useMemo(() => plan?.items.filter((x) => !off.has(key(x))) ?? [], [plan, off]);
  const who = useMemo(() => new Set(chosen.map((x) => x.employee_id)).size, [chosen]);
  const left = plan ? plan.places - plan.filled : 0;
  const toggle = (items: FillItem[], on: boolean) => setOff((o) => { const n = new Set(o); items.forEach((x) => (on ? n.delete(key(x)) : n.add(key(x)))); return n; });

  const run = async (kind: 'send' | 'draft' | 'offer') => {
    setBusy(kind); setError(null); setOk(null); setAt(0);
    try {
      if (kind === 'offer') {
        const n = await offerOpenPlaces(supabase(), from, to, params.hotel || undefined);
        setOk(n ? `${people(n)} were told about the open shifts.` : 'Nobody with the right job is free for these shifts.');
      } else {
        const r = await autoFillApply(supabase(), chosen, kind === 'send', setAt);
        await load();
        setDone({ title: `${r.done.toLocaleString('en-US')} ${r.done === 1 ? 'place' : 'places'} filled`, note: kind === 'send' ? `${people(r.people)} got one alert with their new duties.` : 'Saved as drafts. Staff see nothing until you send the roster.',
          failed: r.failed.map((f) => `${f.name}, ${longDay(f.date)}: ${f.reason}`) });
      }
    } catch (e) { if (kind !== 'offer') await load().catch(() => {}); setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: insets.bottom + 130 }}>
        <DarkTop>
          <DarkTitle title={params.name ? `Fill ${params.name}` : 'Fill all empty places'} onBack={() => router.back()} />
          <View style={{ marginTop: 14 }}>
            {params.from ? <T style={{ color: colors.heroText, fontSize: 16 }}>{from === to ? longDay(from) : rangeText(from, to)}</T> : <Segments dark value={days} onChange={(d) => { setDone(null); setOk(null); setDays(d); }} options={[{ value: 1, label: 'Today' }, { value: 2, label: '2 days' }, { value: 7, label: '7 days' }, { value: 14, label: '14 days' }]} />}
          </View>
          {plan ? (
            <View style={{ marginTop: 18 }}>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                <T style={{ fontFamily: fontHead, fontSize: 52, lineHeight: 58, letterSpacing: -1.5, color: colors.highlight }}>{chosen.length.toLocaleString('en-US')}</T>
                <T style={{ fontFamily: fontSemi, fontSize: 17, color: '#FFFFFF', flex: 1 }}>{plan.places ? `of ${plan.places.toLocaleString('en-US')} empty places` : 'empty places. All full.'}</T>
              </View>
              {plan.places > 0 && <View style={{ height: 10, borderRadius: 5, backgroundColor: onDark.fill, marginTop: 10, overflow: 'hidden' }}><View style={{ width: `${(chosen.length / plan.places) * 100}%`, height: 10, borderRadius: 5, backgroundColor: colors.highlight }} /></View>}
              <T style={{ color: colors.heroText, fontSize: 14.5, marginTop: 10 }}>Right job, valid papers, 10 hours of rest, within weekly hours. People who know the hotel come first.</T>
            </View>
          ) : !error ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 22, minHeight: 92 }}>
              <ActivityIndicator color={colors.highlight} /><T style={{ color: '#FFFFFF', fontFamily: fontSemi }}>Finding the best people</T>
            </View>
          ) : null}
        </DarkTop>
        <View style={{ padding: 20 }}>
          <Message error={error} ok={ok} />
          {done && (
            <View style={{ backgroundColor: colors.tint, borderRadius: 22, padding: 18, marginBottom: 14 }}>
              <T style={{ fontFamily: fontHead, fontSize: 19 }}>{`✓ ${done.title}`}</T>
              <T style={{ marginTop: 4 }}>{done.note}</T>
              {done.failed.slice(0, 5).map((f) => <T key={f} style={{ color: colors.warning, fontSize: 14, marginTop: 4 }}>{f}</T>)}
            </View>
          )}
          {left > 0 && (
            <View style={{ backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <T style={{ fontFamily: fontSemi, fontSize: 16 }}>{`${left} with nobody free`}</T>
                <T style={{ color: colors.textSecondary, fontSize: 14, marginTop: 2 }}>Staff can ask for these in their app.</T>
              </View>
              <SmallButton label="Offer to staff" busy={busy === 'offer'} disabled={!!busy && busy !== 'offer'} onPress={() => run('offer')} />
            </View>
          )}
          {groups.length > 8 && <View style={{ flexDirection: 'row', marginBottom: 12 }}><SearchBox value={search} onChange={setSearch} placeholder="Find a hotel" /></View>}
          {groups.filter((g) => g.name.toLowerCase().includes(search.trim().toLowerCase())).map((g) => {
            const on = g.items.filter((x) => !off.has(key(x))).length;
            const isOpen = open === g.id;
            return (
              <View key={g.id} style={{ backgroundColor: colors.card, borderRadius: 20, borderWidth: 1, borderColor: colors.line, marginBottom: 8, overflow: 'hidden' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 62 }}>
                  <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on > 0 }} accessibilityLabel={g.name} disabled={!g.items.length} onPress={() => toggle(g.items, on === 0)} style={{ padding: 16, opacity: g.items.length ? 1 : 0.35 }}><Tick on={on > 0} /></Pressable>
                  <Pressable accessibilityRole="button" accessibilityState={{ expanded: isOpen }} onPress={() => setOpen(isOpen ? null : g.id)} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 16, minHeight: 62 }}>
                    <View style={{ flex: 1 }}>
                      <T style={{ fontFamily: fontSemi, fontSize: 16 }}>{g.name}</T>
                      <T style={{ fontSize: 14, color: g.left ? colors.warning : colors.textSecondary }}>{g.left ? `${g.left} with nobody free` : 'All can be filled'}</T>
                    </View>
                    <T style={{ fontFamily: fontHead, fontSize: 18 }}>{`${on}/${g.items.length + g.left}`}</T>
                    <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textSecondary} />
                  </Pressable>
                </View>
                {isOpen && (
                  <View style={{ backgroundColor: colors.quiet, borderTopWidth: 1, borderTopColor: colors.line, paddingVertical: 6 }}>
                    {g.items.map((x) => (
                      <Pressable key={key(x)} accessibilityRole="checkbox" accessibilityState={{ checked: !off.has(key(x)) }} onPress={() => toggle([x], off.has(key(x)))}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 9 }}>
                        <Tick on={!off.has(key(x))} />
                        <View style={{ flex: 1 }}>
                          <T style={{ fontFamily: fontSemi, fontSize: 15 }}>{x.full_name}</T>
                          <T style={{ color: colors.textSecondary, fontSize: 13.5 }}>{`${x.job_role}. ${x.times_at_hotel ? `${x.times_at_hotel} shifts here before` : 'First time here'}, ${Math.round(x.week_minutes / 60)} h that week`}</T>
                        </View>
                        <View style={{ alignItems: 'flex-end' }}>
                          <T style={{ fontFamily: fontSemi, fontSize: 14 }}>{`${WEEKDAY_SHORT[isoWeekday(x.work_date) - 1]} ${Number(x.work_date.slice(8))}`}</T>
                          <T style={{ color: colors.textSecondary, fontSize: 13.5 }}>{dubaiTime(x.starts_at)}</T>
                        </View>
                      </Pressable>
                    ))}
                    {plan?.left.filter((x) => x.hotel_id === g.id).map((x) => (
                      <T key={x.post_id + x.work_date} style={{ color: colors.warning, fontSize: 14, paddingHorizontal: 16, paddingVertical: 6 }}>{`${WEEKDAY_SHORT[isoWeekday(x.work_date) - 1]} ${Number(x.work_date.slice(8))}, ${dubaiTime(x.starts_at)}: ${x.missing} ${x.job_role.toLowerCase()} short`}</T>
                    ))}
                  </View>
                )}
              </View>
            );
          })}
        </View>
      </ScrollView>
      {chosen.length > 0 && (
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20, paddingTop: 14, paddingBottom: insets.bottom + 16, backgroundColor: colors.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, borderWidth: 1, borderColor: colors.line, flexDirection: 'row', gap: 10 }}>
          <SmallButton kind="quiet" label="Save drafts" busy={busy === 'draft'} disabled={!!busy && busy !== 'draft'} onPress={() => run('draft')} />
          <View style={{ flex: 1 }}>
            <Pressable accessibilityRole="button" disabled={!!busy} onPress={() => run('send')} style={{ minHeight: 56, borderRadius: 18, backgroundColor: colors.main, alignItems: 'center', justifyContent: 'center' }}>
              {busy === 'send' ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}><ActivityIndicator color="#FFFFFF" />{at > 0 && <T style={{ fontFamily: fontSemi, color: '#FFFFFF' }}>{`${at.toLocaleString('en-US')} of ${chosen.length.toLocaleString('en-US')}`}</T>}</View> : <T style={{ fontFamily: fontHead, fontSize: 17, color: '#FFFFFF' }}>{`Send to ${people(who)}`}</T>}
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}
