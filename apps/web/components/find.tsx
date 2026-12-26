'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listHotels, staffPage, type Hotel } from '@workforce/api';
import type { Role } from '@workforce/validation';
import { ICON, Icon } from '@/components/icon';
import { Av } from '@/components/person';
import { supabase } from '@/lib/supabase';

type Hit = { key: string; href: string; title: string; sub: string; icon?: string; name?: string };
type Task = Hit & { roles: Role[]; words: string };
const OFFICE: Role[] = ['owner', 'hr', 'operations', 'accountant'];
const RUN: Role[] = ['owner', 'operations'];

// Things the office does often, found by the words they would type.
const TASKS: Task[] = [
  { key: 't18', href: '/send', title: 'Send staff to a hotel', sub: 'Pick the hotel, say how many, press send', icon: ICON.send, roles: RUN, words: 'send deploy staff hotel give duty assign shift need people' },
  { key: 't1', href: '/roster/auto?days=7', title: 'Fill all empty places', sub: 'Next 7 days, every hotel', icon: ICON.roster, roles: RUN, words: 'auto fill empty short staff' },
  { key: 't17', href: '/roster/schedule', title: 'Weekly schedule', sub: 'Pick the days each hotel needs staff', icon: ICON.week, roles: OFFICE, words: 'week days hotel needs plan places numbers schedule' },
  { key: 't2', href: '/overview', title: 'Replace someone who is not there', sub: 'Today', icon: ICON.today, roles: RUN, words: 'replace late sick absent cover' },
  { key: 't3', href: '/roster/quick', title: 'Staff a hotel', sub: 'One team, many days', icon: ICON.roster, roles: RUN, words: 'give duty assign team' },
  { key: 't4', href: '/attendance', title: 'Sign off hours', sub: 'All hotels at once', icon: ICON.clock, roles: RUN, words: 'sign off hours attendance' },
  { key: 't5', href: '/requests', title: 'Answer requests', sub: 'Leave, advances, swaps and time fixes', icon: ICON.inbox, roles: OFFICE, words: 'approve leave advance swap message' },
  { key: 't6', href: '/documents', title: 'Documents to renew', sub: 'Visa, Emirates ID, passport, insurance', icon: ICON.doc, roles: ['owner', 'hr', 'operations'], words: 'visa expired passport emirates insurance' },
  { key: 't7', href: '/payroll', title: 'Check salaries', sub: 'This month', icon: ICON.pay, roles: ['owner', 'accountant'], words: 'payroll salary wps payslip pay' },
  { key: 't8', href: '/invoices', title: 'Issue invoices', sub: 'Every hotel, last month', icon: ICON.invoice, roles: ['owner', 'accountant'], words: 'invoice bill vat hotel money' },
  { key: 't9', href: '/invoices/rates', title: 'Hotel rates', sub: 'What hotels pay for each job', icon: ICON.invoice, roles: ['owner', 'accountant'], words: 'rate price charge' },
  { key: 't12', href: '/overview', title: 'Prepare next week', sub: 'Copies this week and fills the gaps', icon: ICON.roster, roles: RUN, words: 'next week roster copy plan' },
  { key: 't13', href: '/settings/automatic', title: 'What it does by itself', sub: 'Settings, Automatic', icon: ICON.set, roles: ['owner'], words: 'automatic rules approve ask replacement settings' },
  { key: 't16', href: '/roster/message', title: 'Read a hotel’s message', sub: 'Paste it and the people are ready', icon: ICON.inbox, roles: RUN, words: 'whatsapp paste message request hotel need waiters staff email order' },
  { key: 't15', href: '/staff', title: 'Give many staff a duty', sub: 'Tick them on the Staff page', icon: ICON.roster, roles: RUN, words: 'select staff give duty bulk assign shift' },
  { key: 't14', href: '/staff/message', title: 'Message staff', sub: 'And see who has not read it', icon: ICON.inbox, roles: ['owner', 'hr', 'operations'], words: 'message group read remind' },
  { key: 't10', href: '/reports/hotel', title: 'Hotel report', sub: 'Hours for each person', icon: ICON.doc, roles: OFFICE, words: 'report hours excel' },
  { key: 't11', href: '/settings/look', title: 'Look and colours', sub: 'Settings', icon: ICON.set, roles: OFFICE, words: 'theme dark mode color colour settings' },
];

/** Find a person, a hotel or a task from any page. Opens with Ctrl K, or the / key. */
export function Find({ role }: { role: Role }) {
  const router = useRouter();
  const box = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [people, setPeople] = useState<{ for: string; hits: Hit[] }>({ for: '', hits: [] });
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [at, setAt] = useState(0);
  const text = q.trim().toLowerCase();

  const show = useCallback(() => { setQ(''); setAt(0); setOpen(true); }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if ((e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) { e.preventDefault(); show(); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [show]);
  useEffect(() => {
    if (open) { box.current?.showModal(); listHotels(supabase(), { activeOnly: true }).then(setHotels).catch(() => {}); } else box.current?.close();
  }, [open]);
  // Staff are searched on the server, a moment after the last key.
  useEffect(() => {
    if (!open || text.length < 2) return;
    let live = true;
    const h = setTimeout(async () => {
      try {
        const r = await staffPage(supabase(), { search: text, status: 'all' }, 0, 5);
        if (live) setPeople({ for: text, hits: r.rows.map((e) => ({ key: e.id, href: `/staff/${e.id}`, title: e.full_name, name: e.full_name,
          sub: [`ID ${e.staff_no}`, e.job_roles?.name, e.phone, e.status === 'active' ? null : 'left'].filter(Boolean).join(', ') })) });
      } catch { if (live) setPeople({ for: text, hits: [] }); }
    }, 150);
    return () => { live = false; clearTimeout(h); };
  }, [open, text]);

  const groups = useMemo(() => {
    const tasks: Hit[] = TASKS.filter((t) => t.roles.includes(role) && (!text || `${t.title} ${t.words}`.toLowerCase().includes(text))).slice(0, text ? 4 : 8);
    const places: Hit[] = text ? hotels.filter((h) => `${h.name} ${h.short_name}`.toLowerCase().includes(text)).slice(0, 5)
      .flatMap((h) => [{ key: h.id, href: `/attendance?hotel=${h.id}`, title: h.name, sub: 'Who is there now', icon: ICON.hotel }]) : [];
    return [{ name: 'Staff', hits: text.length >= 2 ? people.hits : [] }, { name: 'Hotels', hits: places }, { name: text ? 'Do' : 'Often used', hits: tasks }].filter((g) => g.hits.length);
  }, [text, hotels, people, role]);
  const all = groups.flatMap((g) => g.hits);
  const on = Math.min(at, Math.max(0, all.length - 1));
  const go = (h?: Hit) => { if (h) { setOpen(false); router.push(h.href); } };
  const waiting = text.length >= 2 && people.for !== text;

  return (
    <>
      <button className="findbtn" onClick={show} aria-label="Find a person, hotel or task">
        <Icon d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4" /><span>Find anything</span><kbd>Ctrl K</kbd>
      </button>
      <dialog ref={box} className="finder" aria-label="Find" onClose={() => setOpen(false)} onClick={(e) => { if (e.target === box.current) setOpen(false); }}>
        {open && (
          <div>
            <input autoFocus value={q} placeholder="Name, staff no, phone, hotel or task" aria-label="Find" role="combobox" aria-expanded="true" aria-controls="find-list" aria-activedescendant={all[on] ? `find-${on}` : undefined}
              onChange={(e) => { setQ(e.target.value); setAt(0); }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(all.length - 1, on + 1)); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(0, on - 1)); }
                else if (e.key === 'Enter' && !waiting) { e.preventDefault(); go(all[on]); }
              }} />
            <div className="hits" id="find-list" role="listbox">
              {groups.map((g) => (
                <div key={g.name} role="group" aria-label={g.name}>
                  <div className="navtitle">{g.name}</div>
                  {g.hits.map((h) => {
                    const i = all.indexOf(h);
                    return (
                      <button key={h.key} id={`find-${i}`} role="option" aria-selected={i === on} tabIndex={-1} className={i === on ? 'on' : ''} onMouseMove={() => i !== on && setAt(i)} onClick={() => go(h)}>
                        {h.name ? <Av name={h.name} /> : <span className="av blue" aria-hidden="true"><Icon d={h.icon!} /></span>}
                        <span><b>{h.title}</b><span className="sub">{h.sub}</span></span>
                      </button>
                    );
                  })}
                </div>
              ))}
              {all.length === 0 && <p className="muted">{waiting ? 'Searching…' : `Nothing found for “${q.trim()}”.`}</p>}
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
