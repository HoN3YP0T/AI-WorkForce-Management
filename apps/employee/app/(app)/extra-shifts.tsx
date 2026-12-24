import { cancelShiftClaim, claimOpenShift, myOpenShifts, myShiftClaims, type OpenShift } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Loading, Message, Pill, T, fontHead, fontSemi, supabase, usePagePadding } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, dubaiTime, isoWeekday } from '@workforce/validation';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

const t = strings('en');

/** Extra shifts: empty places for my job on days I am off. I ask, the office gives it or not. */
export default function ExtraShifts() {
  const pad = usePagePadding();
  const [rows, setRows] = useState<OpenShift[] | null>(null);
  const [claimIds, setClaimIds] = useState<Record<string, string>>({});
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

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={[s.page, pad]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 6 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => router.back()} style={s.back}>
          <Ionicons name="chevron-back" size={20} color={colors.text} />
        </Pressable>
        <T style={{ fontFamily: fontHead, fontSize: 26 }}>{t.extraShifts}</T>
      </View>
      <T style={{ color: colors.textSecondary, marginBottom: 16 }}>{t.extraShiftsNote}</T>
      <Message error={error} />
      {!rows ? <Loading /> : rows.map((o) => {
        const key = o.post_id + o.work_date;
        const asked = o.my_claim === 'pending';
        const answered = o.my_claim === 'approved' || o.my_claim === 'declined';
        return (
          <View key={key} style={s.card}>
            <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
              <View style={s.date}>
                <T style={{ fontSize: 12, fontFamily: fontSemi, color: colors.textSecondary }}>{WEEKDAY_SHORT[isoWeekday(o.work_date) - 1]!}</T>
                <T style={{ fontFamily: fontHead, fontSize: 20 }}>{String(Number(o.work_date.slice(8)))}</T>
              </View>
              <View style={{ flex: 1 }}>
                <T style={{ fontFamily: fontSemi, fontSize: 17 }}>{`${dubaiTime(o.starts_at)} – ${dubaiTime(o.ends_at)}`}</T>
                <T style={{ fontSize: 15, marginTop: 2 }}>{o.hotel_name}</T>
                <T style={{ color: colors.textSecondary, marginTop: 2 }}>{[o.department, o.area_note?.toLowerCase()].filter(Boolean).join(', ')}</T>
              </View>
              <Pill text={t.placesLeft(o.missing)} tone="lime" />
            </View>
            {answered ? (
              <T style={{ marginTop: 12, fontFamily: fontSemi, color: o.my_claim === 'approved' ? colors.main : colors.warning }}>
                {o.my_claim === 'approved' ? t.shiftApproved : t.shiftDeclined}
              </T>
            ) : (
              <>
                {asked && <T style={{ marginTop: 10, color: colors.main, fontFamily: fontSemi }}>{`✓ ${t.shiftAsked}`}</T>}
                <Pressable accessibilityRole="button" disabled={busy === key} onPress={() => act(o)}
                  style={[s.btn, asked ? { backgroundColor: colors.quiet } : { backgroundColor: colors.main }]}>
                  <T style={{ fontFamily: fontSemi, fontSize: 16, color: asked ? colors.text : '#fff' }}>{busy === key ? '…' : asked ? t.cancelAsk : t.askForShift}</T>
                </Pressable>
              </>
            )}
          </View>
        );
      })}
      {rows?.length === 0 && <T style={{ color: colors.textSecondary }}>{t.noExtraShifts}</T>}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { paddingHorizontal: 20, backgroundColor: colors.background, flexGrow: 1 },
  back: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  card: { backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 14, marginBottom: 10 },
  date: { width: 54, height: 58, borderRadius: 16, backgroundColor: colors.quiet, alignItems: 'center', justifyContent: 'center' },
  btn: { minHeight: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
});
