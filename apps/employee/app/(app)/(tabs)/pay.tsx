import { carryText, myPay, owedLine, owedSummary, payLines, type OwedSummary, type PayCard } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Card, FadeIn, Loading, Message, Pill, T, fontHead, fontSemi, supabase, usePagePadding } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { formatAed, formatDate } from '@workforce/validation';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

const t = strings('en');
const dayMonth = (iso: string) => formatDate(iso).replace(/ \d{4}$/, '');

/** My pay (design employee-3-pay): this month line by line, what I owe, advance, old payslips. */
export default function Pay() {
  const pad = usePagePadding();
  const [pay, setPay] = useState<PayCard | null | undefined>(undefined);
  const [owed, setOwed] = useState<OwedSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const db = supabase();
    try {
      const [p, o] = await Promise.all([myPay(db), owedSummary(db)]);
      setPay(p); setOwed(o); setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPay(null);
    }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (pay === undefined) return <Loading />;
  const r = pay?.result;
  const owedFils = Math.max(0, owed?.owed_fils ?? 0);
  const paidPart = owed && owed.borrowed_fils > 0 ? Math.min(1, owed.paid_back_fils / owed.borrowed_fils) : 0;
  const segments = 4;
  const carry = pay ? carryText(pay) : null;

  return (
    <ScrollView contentContainerStyle={[s.page, { paddingTop: pad.paddingTop }]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <View style={{ marginBottom: 6 }}>
        {pay && <T style={s.label}>{pay.paid ? t.paidMonth(pay.month_name) : t.soFar(pay.month_name)}</T>}
        <T style={s.title}>{t.myPay}</T>
      </View>
      <Message error={error} />

      {pay && r && pay.inputs.has_terms !== false ? (
        <>
          <FadeIn style={s.hero}>
            <T style={{ color: colors.heroText, fontSize: 15 }}>{pay.paid ? t.youGotOn(dayMonth(pay.paid_at!.slice(0, 10))) : t.youWillGetBy(dayMonth(pay.due_on))}</T>
            <T style={s.big}>{`AED ${formatAed(r.net_fils)}`}</T>
            {!pay.paid && <Pill tone="glass" icon="time-outline" text={t.daysToGo(pay.days_to_go)} />}
          </FadeIn>

          <Card delay={80}>
            {payLines(pay, t.housingAndFood).map((l, i) => (
              <View key={i} style={s.line}>
                <View style={{ flex: 1 }}>
                  <T style={{ fontSize: 17 }}>{l.label}</T>
                  {l.note ? <T style={{ color: colors.textSecondary, fontSize: 15, marginTop: 2 }}>{l.note}</T> : null}
                </View>
                <T style={[{ fontSize: 17, fontWeight: '600' }, l.sign === '-' ? { color: colors.warning } : {}]}>
                  {`${l.sign === '-' ? '− ' : l.sign === '+' ? '+ ' : ''}${formatAed(l.fils)}`}
                </T>
              </View>
            ))}
            <View style={[s.line, s.total]}>
              <T style={{ fontSize: 19, fontWeight: '700' }}>{pay.paid ? t.youGot : t.youGet}</T>
              <T style={{ fontSize: 19, fontWeight: '700' }}>{`AED ${formatAed(r.net_fils)}`}</T>
            </View>
            {carry && <T style={{ color: colors.textSecondary, marginTop: 8 }}>{carry}</T>}
            {!pay.paid && <T style={{ color: colors.textSecondary, marginTop: 8, fontSize: 15 }}>{t.estimateNote}</T>}
          </Card>
        </>
      ) : !error ? (
        <Card><T>{t.noPayYet}</T></Card>
      ) : null}

      {owed && owedFils > 0 && (
        <Pressable accessibilityRole="button" onPress={() => router.push('/owe')}>
          <Card>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <T style={{ fontSize: 18, fontWeight: '600' }}>{t.youOweCompany}</T>
              <T style={{ fontFamily: fontHead, fontSize: 30, color: colors.warning }}>{`AED ${formatAed(owedFils)}`}</T>
            </View>
            <View style={s.bar} accessibilityLabel={`${Math.round(paidPart * 100)}% paid back`}>
              {Array.from({ length: segments }, (_, i) => (
                <View key={i} style={[s.seg, { backgroundColor: (i + 1) / segments <= paidPart + 0.001 ? colors.main : colors.quiet }]} />
              ))}
            </View>
            <T style={{ color: colors.textSecondary, fontSize: 16 }}>{owedLine(owed)}</T>
          </Card>
        </Pressable>
      )}

      <View style={{ flexDirection: 'row', gap: 12, marginTop: 4 }}>
        <Pressable accessibilityRole="button" style={[s.btn, { backgroundColor: colors.highlight }]} onPress={() => router.push('/advance')}>
          <T style={s.btnText}>{t.askForAdvance}</T>
        </Pressable>
        <Pressable accessibilityRole="button" style={[s.btn, { backgroundColor: colors.quiet }]} onPress={() => router.push('/payslips')}>
          <T style={s.btnText}>{t.oldPayslips}</T>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { padding: 20, paddingBottom: 32, backgroundColor: colors.background, flexGrow: 1, gap: 12 },
  title: { fontFamily: fontHead, fontSize: 30, color: colors.text, letterSpacing: -0.6, marginTop: 4 },
  label: { fontSize: 12, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase', color: colors.textSecondary },
  hero: { backgroundColor: colors.main, borderRadius: 28, padding: 22 },
  big: { color: colors.highlight, fontFamily: fontHead, fontSize: 42, letterSpacing: -1.2, marginTop: 6, marginBottom: 10 },
  line: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 8, gap: 12 },
  total: { borderTopWidth: 1, borderTopColor: colors.line, marginTop: 6, paddingTop: 14 },
  bar: { flexDirection: 'row', gap: 6, marginVertical: 14 },
  seg: { flex: 1, height: 12, borderRadius: 6 },
  btn: { flex: 1, minHeight: 56, borderRadius: 18, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  btnText: { fontFamily: fontSemi, fontSize: 15, textAlign: 'center', color: colors.text },
});
