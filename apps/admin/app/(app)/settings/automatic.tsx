import { autoSettings, saveAutoSetting, type AutoKey, type AutoSetting } from '@workforce/api';
import { IconButton, Loading, Message, Screen, T, Title, fontHead, fontSemi, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT } from '@workforce/validation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Switch, View } from 'react-native';

const TITLES: Record<AutoKey, { title: string; on: string; off: string }> = {
  ask_missing: { title: 'Ask people who have not come', on: 'Their phone asks if they are coming. They answer with one tap, and you see it on Today.', off: 'You see who is missing on Today and ask them yourself.' },
  offer_cover: { title: 'Find a replacement', on: 'When someone cannot come or has not come, the shift is offered to the best free people. The first to say yes gets it.', off: 'You choose the replacement on Today. It still shows you the best free people.' },
  requests: { title: 'Approve small requests', on: 'Only when it causes no problem and stays inside these limits. Everything else waits for you.', off: 'Every request waits for you.' },
  next_week: { title: 'Plan next week', on: 'Copies this week, leaves out people on leave, and fills the empty places at every hotel. Nothing goes to staff until you send it.', off: 'You prepare next week from Today with one button.' },
};

/** The parts the program does by itself. Each one can be turned off, and has its own limits. */
export default function Automatic() {
  const { profile } = useAuth();
  const [list, setList] = useState<AutoSetting[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const load = useCallback(() => autoSettings(supabase()).then(setList).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);
  // Several taps on + or - are saved once, a moment after the last tap. Leaving the screen saves at once.
  const waiting = useRef(new Map<AutoKey, { timer: ReturnType<typeof setTimeout>; run: () => Promise<void> }>());
  useEffect(() => { const w = waiting.current; return () => { for (const x of w.values()) { clearTimeout(x.timer); void x.run(); } }; }, []);
  if (profile?.role !== 'owner') return <Screen><Title>What is done for you</Title><Message error="Only the owner can change these settings." /></Screen>;
  if (!list) return error ? <Screen><Title>What is done for you</Title><Message error={error} /></Screen> : <Loading />;

  const save = (next: AutoSetting, text: string, wait = 0) => {
    setList((l) => l!.map((x) => (x.key === next.key ? next : x)));
    setOk(null); setError(null);
    const run = async () => {
      waiting.current.delete(next.key);
      try { await saveAutoSetting(supabase(), next.key, next.active, next.value); setOk(text); }
      catch (e) { setError(e instanceof Error ? e.message : String(e)); await load(); }
    };
    const old = waiting.current.get(next.key);
    if (old) clearTimeout(old.timer);
    waiting.current.set(next.key, { run, timer: setTimeout(run, wait) });
  };

  return (
    <Screen>
      <Title sub="It works every 5 minutes. Everything it does is listed on Today.">What is done for you</Title>
      <Message error={error} ok={ok} />
      {list.map((s) => (
        <View key={s.key} style={{ backgroundColor: colors.card, borderRadius: 24, borderWidth: s.active ? 2 : 1, borderColor: s.active ? colors.main : colors.line, padding: 16, marginBottom: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <T style={{ fontFamily: fontHead, fontSize: 19, flex: 1 }}>{TITLES[s.key].title}</T>
            <Switch accessibilityLabel={TITLES[s.key].title} value={s.active} trackColor={{ true: colors.main, false: '#A9B0C6' }} thumbColor="#FFFFFF"
              onValueChange={(active) => save({ ...s, active }, `${TITLES[s.key].title}: ${active ? 'turned on' : 'turned off'}.`)} />
          </View>
          <T style={{ color: colors.textSecondary, fontSize: 15, marginTop: 4 }}>{s.active ? TITLES[s.key].on : TITLES[s.key].off}</T>
          {s.active && <Limits s={s} change={(value) => save({ ...s, value } as AutoSetting, 'Saved.', 700)} />}
        </View>
      ))}
    </Screen>
  );
}

function Limits({ s, change }: { s: AutoSetting; change: (value: AutoSetting['value']) => void }) {
  if (s.key === 'ask_missing') return <Step label="Ask after" value={s.value.after_minutes} unit="min" by={5} min={5} max={240} onChange={(n) => change({ after_minutes: n })} />;
  if (s.key === 'offer_cover') {
    const v = s.value;
    return (
      <>
        <Step label="Offer it after" value={v.after_minutes} unit="min" by={5} min={5} max={240} onChange={(n) => change({ ...v, after_minutes: n })} />
        <Step label="Ask this many people" value={v.people} by={1} min={1} max={20} onChange={(n) => change({ ...v, people: n })} />
      </>
    );
  }
  if (s.key === 'next_week') {
    const v = s.value;
    return (
      <>
        <T style={{ fontFamily: fontSemi, fontSize: 15.5, marginTop: 14, marginBottom: 8 }}>Every week on</T>
        <View style={{ flexDirection: 'row', gap: 5 }}>
          {WEEKDAY_SHORT.map((label, i) => {
            const on = v.weekday === i + 1;
            return (
              <Pressable key={label} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => change({ ...v, weekday: i + 1 })}
                style={{ flex: 1, minHeight: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? colors.main : colors.quiet }}>
                <T style={{ fontFamily: fontSemi, fontSize: 14, color: on ? '#FFFFFF' : colors.text }}>{label}</T>
              </Pressable>
            );
          })}
        </View>
        <Step label="At" value={v.hour} show={(n) => `${String(n).padStart(2, '0')}:00`} by={1} min={0} max={23} onChange={(hour) => change({ ...v, hour })} />
      </>
    );
  }
  const v = s.value;
  return (
    <>
      <Step label="Leave, up to" note="If no shift is left empty. Sick leave needs its photo." value={v.leave_days} unit={v.leave_days === 1 ? 'day' : 'days'} by={1} min={0} max={30} onChange={(n) => change({ ...v, leave_days: n })} />
      <Step label="Advance, up to" note="If it can be paid back within the 15% limit." value={v.advance_fils / 100} show={(n) => `AED ${n.toLocaleString('en-US')}`} by={100} min={0} max={5000} onChange={(n) => change({ ...v, advance_fils: n * 100 })} />
      <Step label="Clock time fix, up to" note="From the planned time." value={v.time_fix_minutes} unit="min" by={5} min={0} max={120} onChange={(n) => change({ ...v, time_fix_minutes: n })} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14 }}>
        <T style={{ fontFamily: fontSemi, fontSize: 15.5, flex: 1 }}>Swaps that both people agreed to</T>
        <Switch accessibilityLabel="Swaps that both people agreed to" value={v.swap} trackColor={{ true: colors.main, false: '#A9B0C6' }} thumbColor="#FFFFFF" onValueChange={(swap) => change({ ...v, swap })} />
      </View>
    </>
  );
}

/** A number changed with minus and plus, so nothing has to be typed. */
function Step({ label, note, value, unit, show, by, min, max, onChange }: {
  label: string; note?: string; value: number; unit?: string; show?: (n: number) => string; by: number; min: number; max: number; onChange: (n: number) => void;
}) {
  const text = show ? show(value) : unit ? `${value} ${unit}` : String(value);
  const move = (d: number) => { const n = Math.min(max, Math.max(min, value + d)); if (n !== value) onChange(n); };
  return (
    <View style={{ marginTop: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <T style={{ fontFamily: fontSemi, fontSize: 15.5, flex: 1 }}>{label}</T>
        <IconButton icon="remove" label={`${label}: less`} size={44} onPress={() => move(-by)} />
        <View accessibilityLiveRegion="polite" style={{ minWidth: 78, alignItems: 'center' }}><T style={{ fontFamily: fontHead, fontSize: 17 }}>{text}</T></View>
        <IconButton icon="add" label={`${label}: more`} size={44} onPress={() => move(by)} />
      </View>
      {note ? <T style={{ color: colors.textSecondary, fontSize: 14, marginTop: 2 }}>{note}</T> : null}
    </View>
  );
}
