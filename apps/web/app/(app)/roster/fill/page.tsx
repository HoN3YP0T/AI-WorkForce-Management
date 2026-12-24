'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { fillPost, fillSuggestions, isPlanningLimit, listPosts, openPosts, type OpenPost, type Suggestion } from '@workforce/api';
import { dubaiTime, dubaiToday, longDay, minutesText } from '@workforce/validation';
import { can, useProfile } from '@/components/session';
import { supabase } from '@/lib/supabase';

const initials = (n: string) => n.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();

function FillInner() {
  const p = useProfile();
  const router = useRouter();
  const params = useSearchParams();
  const postId = params.get('post');
  const date = params.get('date') ?? dubaiToday();
  const [post, setPost] = useState<OpenPost | null>(null);
  const [skills, setSkills] = useState<string>('');
  const [list, setList] = useState<Suggestion[] | null>(null);
  const [pick, setPick] = useState<Suggestion | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const db = supabase();
      const all = await openPosts(db, date, date);
      const o = all.find((x) => x.post_id === postId);
      if (!o) return setError('This post was not found for that day.');
      setPost(o);
      const ps = await listPosts(db, o.hotel_id).catch(() => []);
      const hp = ps.find((x) => x.id === o.post_id);
      if (hp?.area_note) setSkills(hp.area_note);
      const s = await fillSuggestions(db, {
        hotelId: o.hotel_id, startsAt: o.starts_at, endsAt: o.ends_at, breakMinutes: o.break_minutes, jobRoleId: o.job_role_id,
        skillIds: o.required_skill_ids, languageIds: o.language_ids, outdoor: o.is_outdoor,
      });
      setList(s);
      setPick(s.find((x) => !x.blocked && !x.needs_override && x.has_skills) ?? null);
    })().catch((e) => setError(e.message));
  }, [postId, date]);

  if (!can(p, 'owner', 'operations')) return <p className="error">Only the owner or operations can give duties.</p>;
  if (error && !post) return <p className="error">{error}</p>;
  if (!post || !list) return <p className="muted">Loading</p>;

  const startsIn = Math.round((new Date(post.starts_at).getTime() - Date.now()) / 60000);
  const when = date === dubaiToday() ? (startsIn > 0 ? `Today, starts in ${minutesText(startsIn)}` : 'Today, already started') : longDay(date);
  const needsReason = !!pick?.needs_override;

  const send = async () => {
    if (!pick) return;
    setBusy(true);
    setError(null);
    try {
      await fillPost(supabase(), post, pick.employee_id, { send: true, overrideReason: needsReason ? reason : undefined });
      router.push(`/roster?hotel=${post.hotel_id}&week=${date}`);
    } catch (e) {
      setError(e instanceof Error ? (isPlanningLimit(e) ? `${e.message}. Only the owner can go over this, with a written reason.` : e.message) : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ maxWidth: 720 }}>
      <div className="head">
        <div>
          <p style={{ margin: 0 }}><Link href={`/roster?hotel=${post.hotel_id}&week=${date}`}>Roster</Link></p>
          <h1>Fill a post</h1>
          <p>{post.hotel_name}</p>
        </div>
      </div>
      <div className="post-head">
        <div className="when">{when}</div>
        <div className="big">{dubaiTime(post.starts_at)} – {dubaiTime(post.ends_at)}</div>
        <div>{post.department}{skills ? `, ${skills.toLowerCase()}` : ''}. {post.missing === 1 ? '1 person' : `${post.missing} people`} needed.</div>
      </div>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
        <h2>Best matches</h2>
        <span className="muted">Free that day, right job, valid documents, within hours</span>
      </div>
      {list.map((s) => {
        const on = pick?.employee_id === s.employee_id;
        return (
          <button key={s.employee_id} className={`sug${on ? ' on' : ''}${s.blocked ? ' blocked' : ''}`} disabled={s.blocked}
            aria-pressed={on} onClick={() => { setPick(s); setReason(''); }}>
            <span className="av">{initials(s.full_name)}</span>
            <span className="mid">
              <b>{s.full_name}</b>
              <span className={s.problems.length ? 'warn' : ''}>{s.problems.length ? '⚠ ' : ''}{s.reason}</span>
            </span>
            <span className="h">{Math.round(s.week_minutes / 60)} h</span>
          </button>
        );
      })}
      {list.length === 0 && <p className="muted">Nobody with this job is free. Try another day or ask HR to add staff.</p>}
      {needsReason && (
        can(p, 'owner') ? (
          <label className="field" style={{ marginTop: 12 }}>
            {pick!.reason}. Write why you are going over this limit (kept in the change history)
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
        ) : <p className="warn">⚠ {pick!.reason}. Only the owner can give this duty, with a written reason.</p>
      )}
      {error && <p className="error" role="alert">⚠ {error}</p>}
      <button className="btn dark" style={{ width: '100%', minHeight: 60, fontSize: 18, marginTop: 16 }}
        disabled={!pick || busy || (needsReason && (!can(p, 'owner') || reason.trim().length < 5))} onClick={send}>
        {pick ? `Send duty to ${pick.full_name.split(' ')[0]}` : 'Choose someone'}
      </button>
    </div>
  );
}

export default function FillPage() {
  return <Suspense fallback={<p className="muted">Loading</p>}><FillInner /></Suspense>;
}
