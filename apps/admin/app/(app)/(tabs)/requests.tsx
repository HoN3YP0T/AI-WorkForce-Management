import { decideRequest, decideShiftClaim, describeRequest, officeThreads, requestsWaiting, shiftClaimsWaiting, type ShiftClaim, type WaitingRequest } from '@workforce/api';
import { Loading, Message, T, fontHead, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { dubaiTime, longDay } from '@workforce/validation';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';

const UNDO_MS = 6000;
type Pending = { approve: boolean; timer: ReturnType<typeof setTimeout>; run: () => void };

/**
 * Requests (approved design admin-3-requests): leave, advances, swaps and time fixes,
 * each with its effect on staffing or salary. A decision is sent after a few seconds,
 * so Undo can take it back.
 */
export default function Requests() {
  const { profile } = useAuth();
  const isOwner = profile?.role === 'owner';
  const plans = profile?.role === 'owner' || profile?.role === 'operations';
  const [claims, setClaims] = useState<ShiftClaim[]>([]);
  const [claimDone, setClaimDone] = useState<Record<string, string>>({});
  const [claimBusy, setClaimBusy] = useState<string | null>(null);
  const [rows, setRows] = useState<WaitingRequest[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [done, setDone] = useState<Record<string, 'Approved' | 'Declined'>>({});
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const timers = useRef<Record<string, Pending>>({});

  const load = useCallback(async () => {
    try {
      const db = supabase();
      const [r, th, cl] = await Promise.all([requestsWaiting(db), officeThreads(db, 50), shiftClaimsWaiting(db).catch(() => [] as ShiftClaim[])]);
      setRows(r);
      setClaims(cl);
      setClaimDone({});
      setUnread(th.reduce((a, x) => a + x.unread, 0));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  // Leaving the screen sends any decision still waiting for its Undo time.
  useEffect(() => () => { Object.values(timers.current).forEach((p) => { clearTimeout(p.timer); p.run(); }); }, []);

  const decide = (r: WaitingRequest, approve: boolean) => {
    const key = r.kind + r.id;
    const reason = reasons[key]?.trim();
    const run = async () => {
      delete timers.current[key];
      try {
        await decideRequest(supabase(), r.kind, r.id, approve, { overrideReason: approve ? reason : undefined });
        setPending((p) => ({ ...p, [key]: false }));
      } catch (e) {
        setDone((d) => { const n = { ...d }; delete n[key]; return n; });
        setPending((p) => ({ ...p, [key]: false }));
        setErrors((x) => ({ ...x, [key]: e instanceof Error ? e.message : String(e) }));
      }
    };
    setErrors((x) => ({ ...x, [key]: '' }));
    setDone((d) => ({ ...d, [key]: approve ? 'Approved' : 'Declined' }));
    setPending((p) => ({ ...p, [key]: true }));
    timers.current[key] = { approve, timer: setTimeout(run, UNDO_MS), run };
  };
  const undo = (key: string) => {
    const p = timers.current[key];
    if (!p) return;
    clearTimeout(p.timer);
    delete timers.current[key];
    setDone((d) => { const n = { ...d }; delete n[key]; return n; });
    setPending((x) => ({ ...x, [key]: false }));
  };

  if (!rows && !error) return <Loading />;
  const left = (rows ?? []).filter((r) => !done[r.kind + r.id]).length + claims.filter((c) => !claimDone[c.id]).length;
  // Requests with nothing to check: the right person can decide, nothing blocks it, no limit to go over.
  const ready = (rows ?? []).filter((r) => {
    const c = describeRequest(r);
    return !done[r.kind + r.id] && r.can_decide && !c.blocked && !c.needsOverride;
  });
  const decideClaim = async (c: ShiftClaim, approve: boolean) => {
    setClaimBusy(c.id);
    setErrors((x) => ({ ...x, [c.id]: '' }));
    try {
      const r = await decideShiftClaim(supabase(), c.id, approve);
      setClaimDone((d) => ({ ...d, [c.id]: approve ? `✓ Approved, duty sent${r.others_declined ? `. ${r.others_declined} others told it is filled` : ''}` : '✕ Declined' }));
      if (approve) load();
    } catch (e) {
      setErrors((x) => ({ ...x, [c.id]: e instanceof Error ? e.message : String(e) }));
    } finally {
      setClaimBusy(null);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={s.page} keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); setDone({}); await load(); setRefreshing(false); }} />}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 14 }}>
        <T style={s.title}>Requests</T>
        <T style={{ color: colors.textSecondary, fontSize: 18 }}>{`${left} waiting`}</T>
      </View>
      <Pressable accessibilityRole="button" onPress={() => router.push('/messages')} style={s.messages}>
        <T style={{ fontSize: 18, fontWeight: '600', flex: 1 }}>{'💬 Messages from staff'}</T>
        <T style={{ fontSize: 17, fontWeight: '700', color: unread ? colors.warning : colors.textSecondary }}>{unread ? `${unread} new ›` : '›'}</T>
      </Pressable>
      <Message error={error} />
      {ready.length > 1 && (
        <Pressable accessibilityRole="button" onPress={() => ready.forEach((r) => decide(r, true))} style={s.all}>
          <View style={{ flex: 1 }}>
            <T style={{ fontSize: 17, fontWeight: '700', color: '#fff' }}>{`Approve all ${ready.length} with no problems`}</T>
            <T style={{ color: colors.heroText, marginTop: 2 }}>Each one can still be undone for a few seconds.</T>
          </View>
          <T style={{ fontSize: 22, color: colors.highlight }}>✓</T>
        </Pressable>
      )}
      {claims.length > 0 && <T style={s.section}>{`Shift requests · ${claims.filter((c) => !claimDone[c.id]).length}`}</T>}
      {claims.map((c) => (
        <View key={c.id} style={s.card}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
            <T style={{ fontSize: 20, fontWeight: '700', flex: 1 }}>{c.full_name}</T>
            <T style={{ fontFamily: fontHead, fontSize: 18 }}>{`${dubaiTime(c.starts_at)}–${dubaiTime(c.ends_at)}`}</T>
          </View>
          <T style={{ fontSize: 17, marginTop: 6 }}>{`Asks for ${c.hotel_name}, ${c.department}, ${longDay(c.work_date)}`}</T>
          {c.note ? <T style={{ color: colors.textSecondary, marginTop: 4 }}>{`"${c.note}"`}</T> : null}
          <T style={{ fontSize: 17, marginTop: 8, fontWeight: '600', color: c.problem ? colors.warning : colors.main }}>
            {c.problem ? `⚠ ${c.problem}` : c.still_missing > 0 ? `✓ Fits. ${c.still_missing} ${c.still_missing === 1 ? 'place' : 'places'} still empty` : '⚠ This shift is already full'}
          </T>
          {claimDone[c.id] ? (
            <View style={s.doneRow}><T style={{ fontSize: 17, fontWeight: '700', flex: 1 }}>{claimDone[c.id]}</T></View>
          ) : plans ? (
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
              <Pressable accessibilityRole="button" disabled={claimBusy === c.id} onPress={() => decideClaim(c, false)} style={[s.btn, { backgroundColor: colors.background }]}>
                <T style={{ fontSize: 18, fontWeight: '700' }}>Decline</T>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={claimBusy === c.id || c.blocked || c.still_missing === 0} onPress={() => decideClaim(c, true)}
                style={[s.btn, { backgroundColor: c.blocked || c.still_missing === 0 ? colors.disabled : colors.main }]}>
                <T style={{ fontSize: 18, fontWeight: '700', color: c.blocked || c.still_missing === 0 ? colors.textSecondary : '#fff' }}>Give the shift</T>
              </Pressable>
            </View>
          ) : <T style={{ color: colors.textSecondary, marginTop: 10 }}>The owner or operations decides this one.</T>}
          {errors[c.id] ? <Message error={errors[c.id]} /> : null}
        </View>
      ))}
      {claims.length > 0 && (rows?.length ?? 0) > 0 && <T style={s.section}>Leave, advances and swaps</T>}
      {(rows ?? []).map((r) => {
        const key = r.kind + r.id;
        const c = describeRequest(r);
        const state = done[key];
        const needsReason = c.needsOverride && isOwner;
        const canApprove = r.can_decide && !c.blocked && (!c.needsOverride || (isOwner && (reasons[key]?.trim().length ?? 0) >= 5));
        return (
          <View key={key} style={s.card}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
              <T style={{ fontSize: 20, fontWeight: '700', flex: 1 }}>{c.name}</T>
              <T style={{ fontFamily: fontHead, fontSize: 22 }}>{c.ask}</T>
            </View>
            <T style={{ fontSize: 17, marginTop: 6 }}>{c.fact}</T>
            <T style={{ fontSize: 17, marginTop: 8, fontWeight: '600', color: c.warn ? colors.warning : colors.main }}>{(c.warn ? '⚠ ' : '✓ ') + c.check}</T>
            {state ? (
              <View style={s.doneRow}>
                <T style={{ fontSize: 18, fontWeight: '700', flex: 1 }}>{(state === 'Approved' ? '✓ ' : '✕ ') + state}</T>
                {pending[key] && timers.current[key] ? (
                  <Pressable accessibilityRole="button" onPress={() => undo(key)} style={s.undo}><T style={{ fontWeight: '700', fontSize: 17 }}>Undo</T></Pressable>
                ) : null}
              </View>
            ) : !r.can_decide ? (
              <T style={{ color: colors.textSecondary, marginTop: 10 }}>The owner decides this one.</T>
            ) : (
              <>
                {needsReason && (
                  <TextInput placeholder="Your reason to go over the limit" placeholderTextColor={colors.textSecondary} value={reasons[key] ?? ''}
                    onChangeText={(v) => setReasons((x) => ({ ...x, [key]: v }))} style={s.reason} accessibilityLabel="Reason to go over the limit" />
                )}
                {c.needsOverride && !isOwner && <T style={{ color: colors.textSecondary, marginTop: 8 }}>Only the owner can approve this, with a reason.</T>}
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                  <Pressable accessibilityRole="button" onPress={() => decide(r, false)} style={[s.btn, { backgroundColor: colors.background }]}>
                    <T style={{ fontSize: 18, fontWeight: '700' }}>Decline</T>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityState={{ disabled: !canApprove }} disabled={!canApprove} onPress={() => decide(r, true)}
                    style={[s.btn, { backgroundColor: canApprove ? colors.main : colors.disabled }]}>
                    <T style={{ fontSize: 18, fontWeight: '700', color: canApprove ? '#fff' : colors.textSecondary }}>Approve</T>
                  </Pressable>
                </View>
              </>
            )}
            {errors[key] ? <Message error={errors[key]} /> : null}
          </View>
        );
      })}
      {rows?.length === 0 && claims.length === 0 && <T style={{ color: colors.textSecondary }}>Nothing is waiting for you.</T>}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { padding: 20, paddingTop: 52, paddingBottom: 32, backgroundColor: colors.background, flexGrow: 1 },
  title: { fontFamily: fontHead, fontSize: 38 },
  card: { backgroundColor: colors.card, borderRadius: 24, padding: 20, marginBottom: 14 },
  btn: { flex: 1, minHeight: 56, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  doneRow: { flexDirection: 'row', alignItems: 'center', marginTop: 12, backgroundColor: colors.highlight, borderRadius: 18, paddingHorizontal: 16, minHeight: 56 },
  undo: { minHeight: 48, paddingHorizontal: 16, justifyContent: 'center' },
  reason: { minHeight: 52, backgroundColor: colors.background, borderRadius: 16, paddingHorizontal: 16, fontSize: 17, color: colors.text, marginTop: 10 },
  all: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.main, borderRadius: 20, padding: 18, marginBottom: 14 },
  section: { fontSize: 13, fontWeight: '700', color: colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 10, marginTop: 6 },
  messages: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card, borderRadius: 20, paddingHorizontal: 18, minHeight: 60, marginBottom: 14 },
});
