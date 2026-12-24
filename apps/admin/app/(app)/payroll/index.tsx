import {
  dueLine, issueText, lineStatus, monthName, payrollCalculate, payrollFixAll, payrollMarkPaid, payrollMonths, payrollSetTakeBack, payrollView, signOffAll,
  type PayrollLine, type PayrollMonth, type PayrollView,
} from '@workforce/api';
import {
  Avatar, Button, DarkTitle, DarkTop, Loading, Message, Pill, Screen, SearchBox, SectionLabel, Segments, Sheet, SmallButton, T, fontHead, fontSemi, supabase, useAuth,
} from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { addDays, dubaiToday, formatAed, formatDate } from '@workforce/validation';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, View } from 'react-native';

const thisMonth = () => dubaiToday().slice(0, 8) + '01';
const has = (l: PayrollLine, kind: string) => l.issues.some((i) => i.kind === kind);
const people = (n: number) => (n === 1 ? '1 person' : `${n.toLocaleString('en-US')} people`);
const names = (l: PayrollLine[]) => `${l.slice(0, 3).map((x) => x.name).join(', ')}${l.length > 3 ? ` and ${l.length - 3} more` : ''}`;
const card = { backgroundColor: colors.card, borderRadius: 24, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 12 } as const;

/** Payroll, as on the website: hours checked, problems fixed, mark as paid. Owner and accountant. */
export default function Payroll() {
  const { profile } = useAuth();
  const owner = profile?.role === 'owner';
  const allowed = owner || profile?.role === 'accountant';
  const [month, setMonth] = useState(thisMonth());
  const [months, setMonths] = useState<PayrollMonth[]>([]);
  const [v, setV] = useState<PayrollView | null>(null);
  const [search, setSearch] = useState('');
  const [only, setOnly] = useState<'all' | 'to_fix' | 'changed'>('all');
  const [asking, setAsking] = useState<'sign' | 'paid' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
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

  const changed = (l: PayrollLine) => Number(l.unpaid_days) > 0 || l.adjustments_fils !== 0 || l.taken_fils > 0 || l.carry_fils > 0;
  const lines = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return (v?.lines ?? []).filter((l) => (only === 'all' || (only === 'to_fix' ? l.status === 'to_fix' : changed(l)))
      && words.every((w) => `${l.name} ${l.staff_no} ${l.job}`.toLowerCase().includes(w)));
  }, [v, search, only]);

  if (!allowed) return <Screen><Message error="Only the owner and the accountant can see salaries." /></Screen>;
  if (!v) return error ? <Screen><Message error={error} /></Screen> : <Loading />;
  const paid = v.status === 'paid';
  const act = async (name: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(name); setError(null); setOk(null);
    try { await fn(); await load(month, true); setOk(done); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null); setAsking(null);
  };

  const toFix = paid ? [] : v.lines.filter((l) => l.status === 'to_fix');
  // Two problems are fixed for everyone in one step: a forgotten clock-out, and too much taken back.
  const clockOuts = owner ? toFix.filter((l) => has(l, 'open_attendance')) : [];
  const tooMuch = toFix.filter((l) => has(l, 'too_much_taken'));
  const easy = new Set([...clockOuts, ...tooMuch].map((l) => l.id));
  const single = toFix.filter((l) => !easy.has(l.id));
  // While the month runs, a hotel is up to date when yesterday is signed off.
  const signTo = v.month_ended ? v.attendance.check_to : addDays(dubaiToday(), -1);
  const unsigned = v.attendance.hotels.filter((h) => !h.ok && (v.month_ended || !h.signed_to || h.signed_to < signTo));
  const signDay = formatDate(signTo).replace(/ \d{4}$/, '');

  const top = (
    <>
      <DarkTop>
        <DarkTitle title={`${v.month_name} salaries`} sub={dueLine(v)} onBack={() => router.back()} />
        <T style={{ fontFamily: fontHead, fontSize: 42, lineHeight: 48, letterSpacing: -1.4, color: '#FFFFFF', marginTop: 16 }}>{`AED ${formatAed(v.totals?.net_fils ?? 0)}`}</T>
        <T style={{ color: colors.heroText, fontSize: 15, marginTop: 2, marginBottom: 16 }}>{`${people(v.totals?.count ?? 0)}, taken back AED ${formatAed(v.totals?.taken_fils ?? 0)}`}</T>
        <Segments dark value={month} onChange={(m) => { setV(null); setOk(null); setError(null); setOnly('all'); setMonth(m); }}
          options={months.map((m) => ({ value: m.pay_month, label: `${monthName(m.pay_month)}${m.status === 'paid' ? ' ✓' : ''}` }))} />
      </DarkTop>
      <View style={{ padding: 20, paddingBottom: 0 }}>
        <Message error={error} ok={ok} />
        {easy.size > 0 && (
          <View style={card}>
            <T style={{ fontFamily: fontHead, fontSize: 18 }}>{`${people(easy.size)} to fix in one step`}</T>
            {clockOuts.length > 0 && <Why title={`${clockOuts.length} forgot to clock out`} text={`Uses the planned end time. ${names(clockOuts)}`} />}
            {tooMuch.length > 0 && <Why title={`${tooMuch.length} would have too much taken back`} text={`Takes less, the rest moves to next month. ${names(tooMuch)}`} />}
            <View style={{ marginTop: 14 }}>
              <SmallButton icon="flash" label={easy.size === 1 ? 'Fix it' : `Fix all ${easy.size}`} busy={busy === 'fix'} disabled={!!busy}
                onPress={() => act('fix', () => payrollFixAll(supabase(), month), `Fixed for ${people(easy.size)}. Each change is kept in the change history.`)} />
            </View>
          </View>
        )}
        {single.slice(0, 5).map((l) => {
          const tx = issueText(l.issues[0]!, l.name);
          return (
            <View key={l.id} style={card}>
              <T style={{ fontFamily: fontSemi, color: colors.warning }}>{tx.strong}</T>
              <T style={{ fontSize: 15, marginTop: 2, marginBottom: 12 }}>{tx.text.trim()}</T>
              {tx.fix ? <SmallButton label={tx.fix.label} busy={busy === l.id} disabled={!!busy} onPress={() => act(l.id, () => payrollSetTakeBack(supabase(), l.id, tx.fix!.amount_fils, 'Kept within WPS 85%'), `${l.name}: AED ${formatAed(tx.fix!.amount_fils)} taken back this month. The rest moves to next month.`)} />
                : <SmallButton kind="quiet" label={has(l, 'open_attendance') ? 'Open attendance' : 'Open staff record'} onPress={() => (has(l, 'open_attendance') ? router.push('/attendance') : router.push(`/staff/${l.employee_id}`))} />}
            </View>
          );
        })}
        {single.length > 5 && <View style={{ marginBottom: 12 }}><SmallButton kind="quiet" label={`${single.length - 5} more to fix`} onPress={() => setOnly('to_fix')} /></View>}
        {!paid && (
          <View style={card}>
            <StepLine done={unsigned.length === 0} title={unsigned.length === 0 ? `Hours signed off up to ${signDay}` : 'Hours not signed off yet'}
              note={unsigned.length === 0 ? undefined : clockOuts.length ? 'Fix the forgotten clock-outs first' : `At ${unsigned.length} ${unsigned.length === 1 ? 'hotel' : 'hotels'}, up to ${signDay}`}
              right={unsigned.length > 0 && owner ? <SmallButton label="Sign off" disabled={!!busy || clockOuts.length > 0} onPress={() => setAsking('sign')} /> : null} />
            <StepLine done={toFix.length === 0} title={toFix.length === 0 ? 'Every salary is right' : `${toFix.length} ${toFix.length === 1 ? 'salary' : 'salaries'} to fix`} />
            <StepLine done={false} title={v.can_mark_paid ? 'Ready to pay' : 'Mark as paid'} note={v.can_mark_paid ? undefined : v.mark_paid_blocked_by ?? undefined} last
              right={v.can_mark_paid && toFix.length === 0 ? <SmallButton label="Mark as paid" disabled={!!busy} onPress={() => setAsking('paid')} /> : null} />
          </View>
        )}
        <SectionLabel>{paid ? 'Paid and closed' : 'Everyone'}</SectionLabel>
        <View style={{ flexDirection: 'row', marginBottom: 12 }}><SearchBox value={search} onChange={setSearch} placeholder={`Find one of ${v.lines.length.toLocaleString('en-US')} people`} /></View>
        <Segments value={only} onChange={setOnly} options={[{ value: 'all', label: `All ${v.lines.length.toLocaleString('en-US')}` }, ...(toFix.length ? [{ value: 'to_fix' as const, label: `To fix ${toFix.length}` }] : []), { value: 'changed', label: `Not the usual pay ${v.lines.filter(changed).length.toLocaleString('en-US')}` }]} />
        <View style={{ height: 12 }} />
      </View>
    </>
  );

  return (
    <>
      <FlatList data={lines} keyExtractor={(l) => l.id} style={{ backgroundColor: colors.background }} contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled"
        initialNumToRender={12} windowSize={7} ListHeaderComponent={top}
        ListEmptyComponent={<T style={{ color: colors.textSecondary, paddingHorizontal: 20 }}>{v.lines.length ? 'Nobody found.' : `No staff employed in ${v.month_name}.`}</T>}
        ListFooterComponent={!paid && v.lines.length ? <View style={{ padding: 20 }}><Button label="Work out again" kind="quiet" busy={busy === 'again'} onPress={() => act('again', () => Promise.resolve(), 'Worked out again.')} /></View> : undefined}
        renderItem={({ item: l }) => (
          <Pressable accessibilityRole="button" onPress={() => router.push(`/staff/${l.employee_id}`)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 20, marginBottom: 8, padding: 14, backgroundColor: colors.card, borderRadius: 20, borderWidth: 1, borderColor: colors.line }}>
            <Avatar name={l.name} size={42} />
            <View style={{ flex: 1 }}>
              <T style={{ fontFamily: fontSemi, fontSize: 16 }}>{l.name}</T>
              <T style={{ color: colors.textSecondary, fontSize: 14 }}>{[l.job, l.extra_fils ? `extra ${formatAed(l.extra_fils)}` : '', l.taken_fils ? `taken back ${formatAed(l.taken_fils)}` : '',
                Number(l.unpaid_days) > 0 ? `${Number(l.unpaid_days)} ${Number(l.unpaid_days) === 1 ? 'day' : 'days'} not paid` : ''].filter(Boolean).join(', ')}</T>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 4 }}>
              <T style={{ fontFamily: fontHead, fontSize: 16.5 }}>{formatAed(l.net_fils)}</T>
              {!paid && l.status === 'to_fix' ? <Pill tone="warn" text={lineStatus(l).text} /> : null}
            </View>
          </Pressable>
        )} />
      <Sheet open={asking === 'sign'} onClose={() => setAsking(null)} title="Sign off everyone's hours?" sub={`Every hotel, up to ${signDay}. After this, those days can no longer be corrected.`}>
        <SmallButton label="Sign off everyone" busy={busy === 'sign'} onPress={() => act('sign', async () => {
          const r = await signOffAll(supabase(), signTo);
          if (r.left.length) throw new Error(`Not ready: ${r.left.map((x) => `${x.hotel} (${x.reason})`).join('; ')}`);
        }, 'Everyone is signed off.')} />
      </Sheet>
      <Sheet open={asking === 'paid'} onClose={() => setAsking(null)} title={`Mark ${v.month_name} as paid?`}
        sub={`AED ${formatAed(v.totals?.net_fils ?? 0)} for ${people(v.totals?.count ?? 0)}. Each person gets a payslip on the phone, what was taken back goes into the amount owed, and ${v.month_name} is locked.`}>
        <SmallButton label="Mark as paid" busy={busy === 'paid'} onPress={() => act('paid', () => payrollMarkPaid(supabase(), month), `${v.month_name} is marked as paid. Payslips went to the staff phones.`)} />
      </Sheet>
    </>
  );
}

function Why({ title, text }: { title: string; text: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent, marginTop: 8 }} />
      <View style={{ flex: 1 }}><T style={{ fontFamily: fontSemi, fontSize: 15.5 }}>{title}</T><T style={{ color: colors.textSecondary, fontSize: 14 }}>{text}</T></View>
    </View>
  );
}

function StepLine({ done, title, note, right, last }: { done: boolean; title: string; note?: string; right?: React.ReactNode; last?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingBottom: last ? 0 : 10, marginBottom: last ? 0 : 10, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.quiet }}>
      <Ionicons name={done ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={done ? colors.good : colors.textSecondary} />
      <View style={{ flex: 1 }}>
        <T style={{ fontFamily: fontSemi, fontSize: 15.5 }}>{title}</T>
        {note ? <T style={{ color: colors.textSecondary, fontSize: 14 }}>{note}</T> : null}
      </View>
      {right}
    </View>
  );
}
