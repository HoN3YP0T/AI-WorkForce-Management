import {
  dueLine, issueText, lineStatus, monthName, payrollCalculate, payrollMarkPaid, payrollMonths, payrollSetTakeBack, payrollView,
  type PayrollMonth, type PayrollView,
} from '@workforce/api';
import { Button, Card, Loading, Message, Screen, T, Title, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { dubaiToday, formatAed, formatDate } from '@workforce/validation';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';

const thisMonth = () => dubaiToday().slice(0, 8) + '01';

/** Payroll, as on the website: attendance checked, check salaries, mark as paid. Owner and accountant. */
export default function Payroll() {
  const { profile } = useAuth();
  const allowed = profile?.role === 'owner' || profile?.role === 'accountant';
  const [month, setMonth] = useState(thisMonth());
  const [months, setMonths] = useState<PayrollMonth[]>([]);
  const [v, setV] = useState<PayrollView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const load = useCallback(async (m: string, recalc: boolean) => {
    const db = supabase();
    const [list, view] = await Promise.all([payrollMonths(db), recalc ? payrollCalculate(db, m) : payrollView(db, m)]);
    setMonths(list); setV(view);
  }, []);
  useEffect(() => {
    if (!allowed) return;
    const m = months.find((x) => x.pay_month === month);
    load(month, m?.status !== 'paid').catch((e) => setError(e.message));
  }, [allowed, month, load]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!allowed) return <Screen><Message error="Only the owner and the accountant can see salaries." /></Screen>;
  if (!v) return error ? <Screen><Message error={error} /></Screen> : <Loading />;
  const paid = v.status === 'paid';
  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true); setError(null); setOk(null);
    try { await fn(); await load(month, true); setOk(done); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const markPaid = () => {
    const total = v.totals ? formatAed(v.totals.net_fils) : '0';
    Alert.alert(`Mark ${v.month_name} as paid?`,
      `AED ${total} for ${v.totals?.count ?? 0} staff. Each person gets a payslip on the phone, what was taken back goes into the amount owed, and ${v.month_name} is locked.`,
      [{ text: 'Cancel', style: 'cancel' }, { text: 'Mark as paid', onPress: () => act(() => payrollMarkPaid(supabase(), month), `${v.month_name} is marked as paid. Payslips went to the staff phones.`) }]);
  };

  return (
    <Screen>
      <Title sub={dueLine(v)}>{`${v.month_name} salaries`}</Title>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }} contentContainerStyle={{ gap: 8 }}>
        {months.map((m) => {
          const on = m.pay_month === month;
          return (
            <Pressable key={m.pay_month} accessibilityRole="button" accessibilityState={{ selected: on }}
              onPress={() => { setV(null); setMonth(m.pay_month); }}
              style={{ minHeight: 40, paddingHorizontal: 14, borderRadius: 14, justifyContent: 'center', backgroundColor: on ? colors.main : colors.card }}>
              <T style={{ fontWeight: '600', color: on ? '#FFFFFF' : colors.text }}>{`${monthName(m.pay_month)}${m.status === 'paid' ? ' ✓' : ''}`}</T>
            </Pressable>
          );
        })}
      </ScrollView>
      <Card dark>
        <T style={{ color: colors.highlight, fontWeight: '600' }}>{paid ? 'Paid and closed' : v.to_fix > 0 ? `${v.to_fix} to fix` : 'Ready to pay'}</T>
        <T style={{ color: '#FFFFFF', fontSize: 34, fontWeight: '700' }}>{`AED ${formatAed(v.totals?.net_fils ?? 0)}`}</T>
        <T style={{ color: '#FFFFFF' }}>{`${v.totals?.count ?? 0} staff, taken back AED ${formatAed(v.totals?.taken_fils ?? 0)}`}</T>
      </Card>
      {!paid && v.attendance.unsigned > 0 && (
        <Card>
          <T style={{ color: colors.warning, fontWeight: '700' }}>Attendance not signed off yet</T>
          <T>{v.attendance.hotels.filter((h) => !h.ok).map((h) => `${h.short_name}${h.signed_to ? ` (to ${formatDate(h.signed_to)})` : ''}`).join(', ')}</T>
          <T style={{ color: colors.textSecondary, marginTop: 4 }}>Sign it off on the website, Attendance.</T>
        </Card>
      )}
      {!paid && v.lines.filter((l) => l.status === 'to_fix').flatMap((l) => l.issues.map((i, k) => {
        const tx = issueText(i, l.name);
        return (
          <Card key={`${l.id}-${k}`}>
            <T><T style={{ color: colors.warning, fontWeight: '700' }}>{tx.strong}</T>{tx.text}</T>
            {tx.fix
              ? <Button label={tx.fix.label} busy={busy} onPress={() => act(() => payrollSetTakeBack(supabase(), l.id, tx.fix!.amount_fils, 'Kept within WPS 85%'),
                  `${l.name}: AED ${formatAed(tx.fix!.amount_fils)} taken back this month. The rest moves to next month.`)} />
              : <Button label="Open staff record" kind="plain" onPress={() => router.push(`/staff/${l.employee_id}`)} />}
          </Card>
        );
      }))}
      <Message error={error} ok={ok} />
      {!paid && v.to_fix === 0 && !v.can_mark_paid && v.mark_paid_blocked_by ? <T style={{ color: colors.textSecondary, marginBottom: 8 }}>{`${v.mark_paid_blocked_by}.`}</T> : null}
      {!paid && <Button label={v.to_fix > 0 ? `Fix ${v.to_fix} first` : 'Mark as paid'} disabled={busy || v.to_fix > 0 || !v.can_mark_paid} onPress={markPaid} />}
      {!paid && <Button label="Work out again" kind="quiet" busy={busy} onPress={() => act(() => Promise.resolve(), 'Worked out again.')} />}
      <Card style={{ paddingVertical: 4 }}>
        {v.lines.map((l, i) => (
          <Pressable key={l.id} accessibilityRole="button" onPress={() => router.push(`/staff/${l.employee_id}`)}
            style={{ paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderColor: colors.quiet }}>
            <View style={{ flexDirection: 'row' }}>
              <T style={{ flex: 1, fontSize: 17, fontWeight: '600' }}>{l.name}</T>
              <T style={{ fontSize: 17, fontWeight: '700' }}>{formatAed(l.net_fils)}</T>
            </View>
            <View style={{ flexDirection: 'row' }}>
              <T style={{ flex: 1, color: colors.textSecondary }}>
                {[l.job, l.extra_fils ? `extra ${formatAed(l.extra_fils)}` : '', l.taken_fils ? `taken back ${formatAed(l.taken_fils)}` : '',
                  Number(l.unpaid_days) > 0 ? `${Number(l.unpaid_days)} days not paid` : ''].filter(Boolean).join(' · ')}
              </T>
              <T style={{ color: lineStatus(l).tone === 'bad' && !paid ? colors.warning : colors.textSecondary, fontWeight: '600' }}>{paid ? 'Paid' : lineStatus(l).text}</T>
            </View>
          </Pressable>
        ))}
        {v.lines.length === 0 && <T style={{ color: colors.textSecondary, paddingVertical: 12 }}>{`No staff employed in ${v.month_name}.`}</T>}
      </Card>
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
