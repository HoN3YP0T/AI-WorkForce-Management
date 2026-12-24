import { cancelShiftClaim, claimOpenShift, myOpenShifts, myShiftClaims, type OpenShift } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { DarkTitle, DarkTop, Loading, Message, Segments, SmallButton, T, fontHead, fontSemi, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, dubaiTime, isoWeekday, longDay } from '@workforce/validation';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';

const t = strings('en');
const PAGE = 8;

/** Extra shifts: empty places for my job on days I am off, one day at a time. I ask, the office gives it or not. */
export default function ExtraShifts() {
  const [rows, setRows] = useState<OpenShift[] | null>(null);
  const [claimIds, setClaimIds] = useState<Record<string, string>>({});
  const [day, setDay] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const db = supabase();
      const [o, c] = await Promise.all([myOpenShifts(db, 14), myShiftClaims(db)]);
      setRows(o);
      setClaimIds(Object.fromEntries(c.filter((x) => x.status === 'pending').map((x) => [x.post_id + x.work_date, x.id])));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRows((r) => r ?? []);
    }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const act = async (o: OpenShift) => {
    const key = o.post_id + o.work_date;
    setBusy(key);
    setError(null);
    try {
      const db = supabase();
      if (o.my_claim === 'pending' && claimIds[key]) await cancelShiftClaim(db, claimIds[key]!);
      else await claimOpenShift(db, o.post_id, o.work_date);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  if (!rows) return <Loading />;
  const days = [...new Set(rows.map((o) => o.work_date))].sort();
  const on = day && days.includes(day) ? day : days[0] ?? null;
  // My own asks come first, then the earliest start.
  const list = rows.filter((o) => o.work_date === on).sort((a, b) => Number(!!b.my_claim) - Number(!!a.my_claim) || a.starts_at.localeCompare(b.starts_at) || a.hotel_name.localeCompare(b.hotel_name));

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={{ paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <DarkTop>
        <DarkTitle title={t.extraShifts} onBack={() => router.back()} />
        <T style={{ color: colors.heroText, marginTop: 12, marginBottom: days.length ? 14 : 0 }}>{t.extraShiftsNote}</T>
        {days.length > 0 && <Segments dark value={on!} onChange={(d) => { setDay(d); setShown(PAGE); }} options={days.map((d) => ({ value: d, label: `${WEEKDAY_SHORT[isoWeekday(d) - 1]} ${Number(d.slice(8))}` }))} />}
      </DarkTop>
      <View style={{ padding: 20 }}>
        <Message error={error} />
        {on && <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 10, paddingHorizontal: 4 }}><T style={{ fontFamily: fontHead, fontSize: 18 }}>{longDay(on)}</T><T style={{ color: colors.textSecondary }}>{t.shiftCount(list.length)}</T></View>}
        {list.slice(0, shown).map((o) => {
          const key = o.post_id + o.work_date;
          const asked = o.my_claim === 'pending';
          const answered = o.my_claim === 'approved' || o.my_claim === 'declined';
          return (
            <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.card, borderRadius: 20, borderWidth: 1, borderColor: asked ? colors.main : colors.line, padding: 14, paddingLeft: 16, marginBottom: 8 }}>
              <View style={{ flex: 1 }}>
                <T style={{ fontFamily: fontSemi, fontSize: 17 }}>{`${dubaiTime(o.starts_at)} – ${dubaiTime(o.ends_at)}`}</T>
                <T style={{ fontSize: 15, marginTop: 1 }}>{o.hotel_name}</T>
                <T style={{ color: asked || o.my_claim === 'approved' ? colors.main : answered ? colors.warning : colors.textSecondary, fontSize: 14, marginTop: 1 }}>
                  {asked ? t.shiftAsked : o.my_claim === 'approved' ? t.shiftApproved : o.my_claim === 'declined' ? t.shiftDeclined : `${o.department}, ${t.placesLeft(o.missing)}`}
                </T>
              </View>
              {!answered && <SmallButton kind={asked ? 'quiet' : 'main'} label={asked ? t.takeBack : t.ask} busy={busy === key} onPress={() => act(o)} />}
            </View>
          );
        })}
        {list.length > shown && <SmallButton kind="quiet" label={t.showMore(list.length - shown)} onPress={() => setShown(shown + 20)} />}
        {rows.length === 0 && <T style={{ color: colors.textSecondary }}>{t.noExtraShifts}</T>}
      </View>
    </ScrollView>
  );
}
