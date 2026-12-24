import { PAY_RULE_LABELS, listPayRules, payRuleText, setPayRule, type PayRule } from '@workforce/api';
import { Button, Card, Input, Message, Screen, T, Title, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { dubaiToday, formatDate } from '@workforce/validation';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable } from 'react-native';

// Same order as the website. Each change starts on a date; months before it keep the old value.
const ORDER = ['salary_due', 'wps_min_pct', 'advance_repayment_max_pct', 'total_deductions_max_pct', 'fines_max_days', 'fines_basis',
  'normal_hours', 'break_rule', 'overtime_limit', 'overtime_pay', 'hourly_rate_basis', 'rest_day_work', 'public_holiday_work',
  'outdoor_ban', 'absence', 'sick_leave_pay', 'ramadan_hours', 'joining_month', 'take_back_order', 'advance_request',
  'annual_leave', 'leave_request', 'clock_in', 'help_contacts'];

export default function PayRules() {
  const { profile } = useAuth();
  const isOwner = profile?.role === 'owner';
  const [rules, setRules] = useState<PayRule[]>([]);
  const [edit, setEdit] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [from, setFrom] = useState(dubaiToday());
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const load = useCallback(() => listPayRules(supabase()).then(setRules).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  if (!profile || !['owner', 'hr'].includes(profile.role)) return <Screen><Message error="Only the owner and HR can see settings." /></Screen>;
  const today = dubaiToday();
  const at = (k: string) => (ORDER.includes(k) ? ORDER.indexOf(k) : 999);
  const keys = [...new Set(rules.map((r) => r.key))].sort((a, b) => at(a) - at(b));
  const current = (key: string) => rules.find((r) => r.key === key && r.valid_from <= today && (!r.valid_to || r.valid_to >= today));
  const later = (key: string) => rules.filter((r) => r.key === key && r.valid_from > today);

  return (
    <Screen>
      <Title sub="Each change starts on a date; earlier months keep the old value">Pay rules</Title>
      <Message error={error} ok={ok} />
      {keys.map((key) => {
        const c = current(key);
        return (
          <Card key={key}>
            <Pressable disabled={!isOwner || !c} accessibilityRole="button" onPress={() => {
              setEdit(edit === key ? null : key); setValue(JSON.stringify(c?.value ?? {})); setFrom(today); setNote(''); setError(null); setOk(null);
            }}>
              <T style={{ fontWeight: '700', fontSize: 17 }}>{PAY_RULE_LABELS[key] ?? key}</T>
              <T>{c ? payRuleText(key, c.value) : 'Not set today'}</T>
              <T style={{ color: colors.textSecondary }}>{c ? `Since ${formatDate(c.valid_from)}${isOwner ? ' · tap to change' : ''}` : ''}</T>
              {later(key).map((r) => <T key={r.id} style={{ color: colors.textSecondary }}>{`From ${formatDate(r.valid_from)}: ${payRuleText(key, r.value)}`}</T>)}
            </Pressable>
            {edit === key && (
              <>
                <T style={{ color: colors.textSecondary, marginTop: 12, marginBottom: 8 }}>Keep the same names and change only the numbers.</T>
                <Input label="New value" value={value} onChangeText={setValue} multiline autoCapitalize="none" autoCorrect={false} />
                <Input label="Starts on (YYYY-MM-DD)" value={from} onChangeText={setFrom} />
                <Input label="Why (kept in the change history)" value={note} onChangeText={setNote} placeholder="Confirmed by our PRO" />
                <Button label="Save" onPress={async () => {
                  setError(null); setOk(null);
                  try {
                    const parsed = JSON.parse(value);
                    await setPayRule(supabase(), key, parsed, from, note);
                    setOk(`${PAY_RULE_LABELS[key] ?? key}: new value from ${formatDate(from)}.`); setEdit(null); await load();
                  } catch (e) {
                    setError(e instanceof SyntaxError ? 'The value is not valid. Keep the same names and change only the numbers.' : (e as Error).message);
                  }
                }} />
                <Button label="Cancel" kind="quiet" onPress={() => setEdit(null)} />
              </>
            )}
          </Card>
        );
      })}
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
