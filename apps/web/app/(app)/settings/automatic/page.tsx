'use client';
import { useCallback, useEffect, useState } from 'react';
import { autoSettings, saveAutoSetting, type AutoKey, type AutoSetting, type AutoValues } from '@workforce/api';
import { WEEKDAY_SHORT, aedToFils } from '@workforce/validation';
import { useProfile } from '@/components/session';
import { SettingsTabs } from '@/components/settings-tabs';
import { FormMessage } from '@/components/ui';
import { supabase } from '@/lib/supabase';

const TITLES: Record<AutoKey, { title: string; off: string }> = {
  ask_missing: { title: 'Ask people who have not come', off: 'You see who is missing on Today and ask them yourself.' },
  offer_cover: { title: 'Find a replacement', off: 'You choose the replacement on Today. It still shows you the best free people.' },
  requests: { title: 'Approve small requests', off: 'Every request waits for you.' },
  next_week: { title: 'Plan next week', off: 'You prepare next week on the Roster page with one button.' },
};

/** The parts the program does by itself. Each one can be turned off, and has its own limits. */
export default function AutomaticPage() {
  const me = useProfile();
  const [list, setList] = useState<AutoSetting[] | null>(null);
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});
  const load = useCallback(() => autoSettings(supabase()).then(setList), []);
  useEffect(() => { load().catch((e) => setMsg({ error: e.message })); }, [load]);
  if (me.role !== 'owner') return <p className="muted">Only the owner can change these settings.</p>;

  const save = async <K extends AutoKey>(key: K, active: boolean, value: AutoValues[K], ok: string) => {
    setMsg({});
    try { await saveAutoSetting(supabase(), key, active, value); setMsg({ ok }); await load(); }
    catch (e) { setMsg({ error: e instanceof Error ? e.message : String(e) }); }
  };

  return (
    <>
      <div className="head"><div><h1>Settings</h1><p>What the program does by itself. It works every 5 minutes, and everything it does is listed on Today.</p></div></div>
      <SettingsTabs />
      <FormMessage error={msg.error} ok={msg.ok} />
      {!list ? <p className="muted">Loading</p> : (
        <div className="autolist">
          {list.map((s) => (
            <section key={s.key} className={`card autopart${s.active ? ' on' : ''}`}>
              <div className="top">
                <h2>{TITLES[s.key].title}</h2>
                <button role="switch" aria-checked={s.active} aria-label={TITLES[s.key].title} className="switch"
                  onClick={() => save(s.key, !s.active, s.value as never, `${TITLES[s.key].title}: ${s.active ? 'turned off' : 'turned on'}.`)}><i /></button>
              </div>
              {s.active ? <Rule key={s.updated_at} s={s} save={(value) => save(s.key, true, value as never, 'Saved.')} /> : <p className="muted">{TITLES[s.key].off}</p>}
            </section>
          ))}
        </div>
      )}
    </>
  );
}

/** The rule as a sentence, with the numbers you can change inside it. A change is saved when you leave the box. */
function Rule({ s, save }: { s: AutoSetting; save: (value: AutoSetting['value']) => void }) {
  const num = (label: string, value: number, put: (n: number) => AutoSetting['value'], min: number, max: number) => (
    <input className="inline" type="number" aria-label={label} defaultValue={value} min={min} max={max}
      onBlur={(e) => { const n = Number(e.target.value); if (Number.isInteger(n) && n >= min && n <= max && n !== value) save(put(n)); else e.target.value = String(value); }} />
  );
  if (s.key === 'ask_missing') return (
    <p>When someone has not clocked in {num('Minutes after the start', s.value.after_minutes, (n) => ({ after_minutes: n }), 5, 240)} minutes after the start, ask on their phone if they are coming. They answer with one tap, and you see it on Today.</p>
  );
  if (s.key === 'offer_cover') return (
    <p>When someone cannot come, or has not come after {num('Minutes after the start', s.value.after_minutes, (n) => ({ ...s.value, after_minutes: n }), 5, 240)} minutes, offer the shift to the {num('How many people', s.value.people, (n) => ({ ...s.value, people: n }), 1, 20)} best free people. The first to say yes gets it.</p>
  );
  if (s.key === 'next_week') return (
    <p>Every <select className="inline" aria-label="Day" value={s.value.weekday} onChange={(e) => save({ ...s.value, weekday: Number(e.target.value) })}>
      {WEEKDAY_SHORT.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}
    </select> at <select className="inline" aria-label="Time" value={s.value.hour} onChange={(e) => save({ ...s.value, hour: Number(e.target.value) })}>
      {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
    </select>, copy this week into next week, leave out people who are on leave, and fill the empty places. Nothing goes to staff until you send it.</p>
  );
  const v = s.value;
  return (
    <>
      <p>A request is approved by itself only when it causes no problem and stays inside these limits. Everything else waits for you.</p>
      <ul className="rules">
        <li>Leave up to {num('Days of leave', v.leave_days, (n) => ({ ...v, leave_days: n }), 0, 30)} days, if no shift is left empty. Sick leave needs its photo.</li>
        <li>An advance up to AED <input className="inline wide" inputMode="decimal" aria-label="Largest advance in AED" defaultValue={String(v.advance_fils / 100)}
          onBlur={(e) => { try { const f = aedToFils(e.target.value || '0'); if (f !== v.advance_fils) save({ ...v, advance_fils: f }); } catch { e.target.value = String(v.advance_fils / 100); } }} />, if it can be paid back within the 15% limit.</li>
        <li>A clock time fix up to {num('Minutes', v.time_fix_minutes, (n) => ({ ...v, time_fix_minutes: n }), 0, 120)} minutes from the planned time.</li>
        <li><label className="row"><input type="checkbox" checked={v.swap} onChange={(e) => save({ ...v, swap: e.target.checked })} /> Swaps that both people agreed to</label></li>
      </ul>
    </>
  );
}
