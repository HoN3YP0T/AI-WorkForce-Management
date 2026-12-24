import { advanceConsentText, advanceQuote, askAdvance, uploadRequestFile, type AdvanceQuote } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Card, Loading, Message, Screen, T, Title, fontHead, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { formatAed } from '@workforce/validation';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SignaturePad, hasSignature, signatureSvg } from '../../lib/signature';

const t = strings('en');
type Point = { x: number; y: number };

/** Ask for an advance (approved design employee-4-advance): see the effect on each salary, sign, send. */
export default function Advance() {
  const { profile } = useAuth();
  const [amount, setAmount] = useState(40000);
  const [months, setMonths] = useState(4);
  const [q, setQ] = useState<AdvanceQuote | null>(null);
  const [strokes, setStrokes] = useState<Point[][]>([]);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const quote = useCallback(async (a: number, m: number) => {
    if (!profile?.employee_id) return;
    try {
      setQ(await advanceQuote(supabase(), profile.employee_id, a, m));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [profile?.employee_id]);
  useEffect(() => { quote(amount, months); }, [amount, months, quote]);

  if (!q && !error) return <Loading />;
  const step = q?.step_fils ?? 10000;
  const min = q?.min_fils ?? 10000;
  const max = q?.max_fils ?? 100000;
  const monthChoices = q ? Array.from({ length: q.months_max - q.months_min + 1 }, (_, i) => q.months_min + i) : [3, 4, 5, 6];
  const blocked = !!q && !q.ok;
  const change = (a: number, m: number) => { setSent(false); setAmount(a); setMonths(m); };

  const send = async () => {
    if (!q || !profile?.employee_id) return;
    if (!hasSignature(strokes)) { setError(t.signFirst); return; }
    setBusy(true);
    setError(null);
    try {
      const db = supabase();
      const svg = signatureSvg(strokes);
      const path = await uploadRequestFile(db, profile.employee_id, 'advance-signature.svg', svg, 'image/svg+xml');
      await askAdvance(db, { amountFils: amount, months, signaturePath: path, consentText: advanceConsentText(q) });
      setSent(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  return (
    <Screen>
      <Title sub={t.upTo(formatAed(max))}>{t.askForAdvance}</Title>
      <Card>
        <T style={{ color: colors.textSecondary }}>{t.howMuch}</T>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Less" disabled={sent || amount <= min} onPress={() => change(Math.max(min, amount - step), months)} style={s.step}><T style={s.stepText}>−</T></Pressable>
          <T style={{ fontFamily: fontHead, fontSize: 40 }}>{`AED ${formatAed(amount)}`}</T>
          <Pressable accessibilityRole="button" accessibilityLabel="More" disabled={sent || amount >= max} onPress={() => change(Math.min(max, amount + step), months)} style={s.step}><T style={s.stepText}>+</T></Pressable>
        </View>
        <T style={{ color: colors.textSecondary, marginTop: 18 }}>{t.howManyMonths}</T>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
          {monthChoices.map((m) => (
            <Pressable key={m} accessibilityRole="button" accessibilityState={{ selected: m === months }} disabled={sent} onPress={() => change(amount, m)}
              style={[s.month, m === months && { backgroundColor: colors.main }]}>
              <T style={[{ fontSize: 19, fontWeight: '700' }, m === months ? { color: '#fff' } : {}]}>{String(m)}</T>
            </Pressable>
          ))}
        </View>
      </Card>

      {q && (
        <Card dark>
          <View style={s.line}><T style={s.dim}>{t.youWillOwe}</T><T style={s.val}>{`AED ${formatAed(q.total_fils)}`}</T></View>
          <View style={s.line}><T style={s.dim}>{t.takenEachMonth}</T><T style={[s.val, blocked ? { color: '#FFB49C' } : {}]}>{`AED ${formatAed(q.monthly_fils)}`}</T></View>
          <View style={[s.line, { borderBottomWidth: 0 }]}><T style={s.dim}>{t.yourPayEachMonth}</T><T style={s.val}>{`AED ${formatAed(q.pay_after_fils)}`}</T></View>
        </Card>
      )}
      <T style={{ color: blocked ? colors.warning : colors.textSecondary, marginBottom: 12, fontSize: 16 }}>
        {blocked ? '⚠ ' + (q?.problem ?? '') : sent ? t.managerWillAnswer : q && q.owed_fils > 0 ? t.includesOwed(formatAed(q.owed_fils)) : t.noInterest}
      </T>

      {!sent && q?.ok && (
        <>
          <T style={{ color: colors.textSecondary, marginBottom: 8 }}>{advanceConsentText(q)}</T>
          <T style={{ fontWeight: '600', marginBottom: 6 }}>{t.signHere}</T>
          <SignaturePad strokes={strokes} onChange={setStrokes} />
          {strokes.length > 0 && <Button label={t.clearSignature} kind="plain" onPress={() => setStrokes([])} />}
        </>
      )}
      <Message error={error} />
      <Button label={sent ? t.requestSent : t.signAndSend} kind={sent ? 'highlight' : 'main'} busy={busy} disabled={blocked || (!sent && !hasSignature(strokes))}
        onPress={() => (sent ? router.back() : send())} />
      <Button label={t.back} kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}

const s = StyleSheet.create({
  step: { width: 56, height: 56, borderRadius: 18, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 28, fontWeight: '700' },
  month: { flex: 1, minHeight: 52, borderRadius: 16, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.15)' },
  dim: { color: '#C9D8D4', fontSize: 17 },
  val: { color: '#fff', fontSize: 21, fontWeight: '700' },
});
