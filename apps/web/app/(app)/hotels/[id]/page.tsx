'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  endPost, getHotel, listJobRoles, listPosts, listProfiles, listShifts, listSkills, listSupervisorHotels, savePost, saveHotel,
  setHotelActive, setSupervisor,
  type Hotel, type HotelPost, type JobRole, type Profile, type ShiftTemplate, type Skill,
} from '@workforce/api';
import { WEEKDAY_SHORT, dubaiToday, hotelInputSchema, postInputSchema } from '@workforce/validation';
import { ask } from '@/components/ask';
import { can, useProfile } from '@/components/session';
import { Field, FormMessage, Select, firstIssue, formObject } from '@/components/ui';
import { supabase } from '@/lib/supabase';

type Data = { h: Hotel; posts: HotelPost[]; jobs: JobRole[]; shifts: ShiftTemplate[]; skills: Skill[]; sups: Profile[] | null; links: { profile_id: string; hotel_id: string }[] };

export default function HotelPage() {
  const { id } = useParams<{ id: string }>();
  const p = useProfile();
  const edit = can(p, 'owner', 'operations');
  const [data, setData] = useState<Data | null>(null);
  const [open, setOpen] = useState<null | 'edit' | 'post'>(null);
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});

  const load = useCallback(async () => {
    const db = supabase();
    const h = await getHotel(db, id);
    if (!h) throw new Error('Hotel not found');
    const [posts, jobs, shifts, skills, links, sups] = await Promise.all([
      listPosts(db, id), listJobRoles(db), listShifts(db), listSkills(db), listSupervisorHotels(db),
      can(p, 'owner') ? listProfiles(db).then((x) => x.filter((y) => y.role === 'supervisor')) : Promise.resolve(null),
    ]);
    setData({ h, posts, jobs, shifts, skills, links, sups });
  }, [id, p]);
  useEffect(() => { load().catch((e) => setMsg({ error: e.message })); }, [load]);

  if (!data) return msg.error ? <p className="error">{msg.error}</p> : <p className="muted">Loading</p>;
  const { h, posts, jobs, shifts, skills, sups, links } = data;
  const perDay = posts.reduce((a, x) => a + x.count_needed, 0);
  const days = (x: HotelPost) => (!h.fixed_week ? 'Picked each week' : x.weekdays.length === 7 ? 'Every day' : x.weekdays.map((d) => WEEKDAY_SHORT[d - 1]).join(', ') || 'No day');
  const skillName = (sid: string) => skills.find((s) => s.id === sid)?.name ?? '';
  const done = async (ok: string) => { setOpen(null); setMsg({ ok }); await load(); };

  return (
    <>
      <div className="head">
        <div>
          <p style={{ margin: 0 }}><Link href="/hotels">Hotels</Link></p>
          <h1>{h.name}</h1>
          <p>{h.address ?? 'No address'} · clock-in within {h.clock_radius_m} m{!h.active && <> · <span className="warn">Not active</span></>}</p>
        </div>
        <div className="row">
          <a className="btn plain" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${h.lat},${h.lng}`}>See on map</a>
          {can(p, 'owner', 'operations') && <Link className="btn primary" href={`/send?hotel=${h.id}`}>Send staff</Link>}
          <Link className="btn plain" href={`/roster/schedule?hotel=${h.id}`}>Weekly schedule</Link>
          {edit && <button className="btn plain" onClick={() => setOpen(open === 'edit' ? null : 'edit')}>Edit hotel</button>}
        </div>
      </div>
      <FormMessage error={msg.error} ok={msg.ok} />

      {open === 'edit' && (
        <form className="card" style={{ marginBottom: 20 }} onSubmit={async (e) => {
          e.preventDefault();
          const parsed = hotelInputSchema.safeParse(formObject(e.currentTarget));
          if (!parsed.success) return setMsg({ error: firstIssue(parsed.error) });
          try { await saveHotel(supabase(), parsed.data, h.id); await done('Hotel saved.'); } catch (x) { setMsg({ error: (x as Error).message }); }
        }}>
          <div className="form">
            <Field label="Name" name="name" defaultValue={h.name} required />
            <Field label="Short name" name="short_name" defaultValue={h.short_name} required />
            <Field label="Address" name="address" defaultValue={h.address ?? ''} />
            <Field label="Latitude" name="lat" defaultValue={String(h.lat)} required />
            <Field label="Longitude" name="lng" defaultValue={String(h.lng)} required />
            <Field label="Clock-in distance (metres)" name="clock_radius_m" type="number" defaultValue={String(h.clock_radius_m)} />
            <Field label="Contact person" name="contact_name" defaultValue={h.contact_name ?? ''} />
            <Field label="Contact phone" name="contact_phone" defaultValue={h.contact_phone ?? ''} />
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn dark" type="submit">Save</button>
            <button className="btn quiet" type="button" onClick={async () => {
              try { await setHotelActive(supabase(), h.id, !h.active); await done(h.active ? 'Hotel set as not active. It leaves the roster and Today.' : 'Hotel is active again.'); }
              catch (x) { setMsg({ error: (x as Error).message }); }
            }}>{h.active ? 'Set as not active' : 'Set as active'}</button>
          </div>
        </form>
      )}

      <div className="stats">
        <div className="stat dark"><div className="label">Posts per day (most)</div><div className="big">{perDay}</div><div className="sub">Across {posts.length} post types</div></div>
        <div className="stat"><div className="label">Contact</div><div className="big" style={{ fontSize: 24 }}>{h.contact_name ?? '—'}</div><div className="sub">{h.contact_phone ?? ''}</div></div>
        <div className="stat violet"><div className="label">Clock-in place</div><div className="big" style={{ fontSize: 24 }}>{h.lat.toFixed(4)}, {h.lng.toFixed(4)}</div><div className="sub">Staff must be within {h.clock_radius_m} m</div></div>
      </div>

      <div className="card">
        <div className="head" style={{ marginBottom: 12 }}>
          <div><h2>Posts needed per shift</h2>{!h.fixed_week && <p className="muted" style={{ margin: '4px 0 0' }}>The days and numbers are picked for each week in the <Link href={`/roster/schedule?hotel=${h.id}`}>weekly schedule</Link>.</p>}</div>
          {edit && <button className="btn quiet" onClick={() => setOpen(open === 'post' ? null : 'post')}>{open === 'post' ? 'Close' : 'Add post'}</button>}
        </div>
        {open === 'post' && (
          <form style={{ marginBottom: 20 }} onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const parsed = postInputSchema.safeParse({
              ...formObject(e.currentTarget),
              required_skill_ids: fd.getAll('required_skill_ids'), language_ids: fd.getAll('language_ids'),
              weekdays: fd.getAll('weekdays').map(Number), is_outdoor: fd.get('is_outdoor') === 'on',
            });
            if (!parsed.success) return setMsg({ error: firstIssue(parsed.error) });
            try { await savePost(supabase(), h.id, parsed.data); await done(h.fixed_week ? 'Post added. Empty posts now show on the roster.' : 'Post added. Pick its days in the weekly schedule.'); }
            catch (x) { setMsg({ error: (x as Error).message }); }
          }}>
            <div className="form">
              <Field label="Department" name="department" required placeholder="Housekeeping" />
              <Select label="Job" name="job_role_id" options={jobs.map((j) => ({ value: j.id, label: j.name }))} />
              <Select label="Shift" name="shift_template_id" options={shifts.map((s) => ({ value: s.id, label: `${s.name}, ${s.start_time.slice(0, 5)} to ${s.end_time.slice(0, 5)}` }))} />
              <Field label="People needed" name="count_needed" type="number" defaultValue="1" min={1} />
              <Field label="Area" name="area_note" placeholder="Villas" />
              <Field label="Uniform" name="uniform_note" placeholder="Grey tunic, badge" />
            </div>
            <fieldset hidden={!h.fixed_week} style={{ border: 0, padding: 0, marginTop: 14 }}>
              <legend className="muted">Days</legend>
              <div className="row">{WEEKDAY_SHORT.map((d, i) => <label key={d} className="row"><input type="checkbox" name="weekdays" value={i + 1} defaultChecked /> {d}</label>)}</div>
            </fieldset>
            <fieldset style={{ border: 0, padding: 0, marginTop: 14 }}>
              <legend className="muted">Must have all of these skills</legend>
              <div className="row">{skills.filter((s) => s.kind === 'skill').map((s) => <label key={s.id} className="row"><input type="checkbox" name="required_skill_ids" value={s.id} /> {s.name}</label>)}</div>
            </fieldset>
            <fieldset style={{ border: 0, padding: 0, marginTop: 14 }}>
              <legend className="muted">Must speak one of these</legend>
              <div className="row">{skills.filter((s) => s.kind === 'language').map((s) => <label key={s.id} className="row"><input type="checkbox" name="language_ids" value={s.id} /> {s.name}</label>)}</div>
            </fieldset>
            <label className="row" style={{ marginTop: 14 }}><input type="checkbox" name="is_outdoor" /> Outdoor work (no work 12:30 to 15:00 in summer)</label>
            <button className="btn dark" type="submit" style={{ marginTop: 14 }}>Save post</button>
          </form>
        )}
        <div className="scroll">
          <table className="list">
            <thead><tr><th>Department</th><th>Job</th><th>Shift</th><th className="num">People</th><th>Days</th><th>Needs</th>{edit && <th />}</tr></thead>
            <tbody>
              {posts.map((x) => (
                <tr key={x.id}>
                  <td>{x.department}{x.area_note ? <span className="muted">, {x.area_note}</span> : null}</td>
                  <td>{x.job_roles?.name}</td>
                  <td>{x.shift_templates ? `${x.shift_templates.name}, ${x.shift_templates.start_time.slice(0, 5)} to ${x.shift_templates.end_time.slice(0, 5)}` : ''}</td>
                  <td className="num">{x.count_needed}</td>
                  <td>{days(x)}</td>
                  <td className="muted">
                    {[...x.required_skill_ids.map(skillName), x.language_ids.length ? x.language_ids.map(skillName).join(' or ') : '', x.is_outdoor ? 'Outdoor' : ''].filter(Boolean).join(', ') || '—'}
                  </td>
                  {edit && (
                    <td>
                      <button className="btn quiet" onClick={async () => {
                        if (!(await ask('End this post from tomorrow? Past duties keep their link to it.', 'End post'))) return;
                        try { await endPost(supabase(), x.id, dubaiToday()); await done('Post ended.'); } catch (e) { setMsg({ error: (e as Error).message }); }
                      }}>End post</button>
                    </td>
                  )}
                </tr>
              ))}
              {posts.length === 0 && <tr><td colSpan={7} className="muted">No posts yet. Add the posts needed per shift so empty posts show on the roster.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {sups && (
        <div className="card">
          <h2 style={{ marginBottom: 8 }}>Hotel supervisors</h2>
          <p className="muted" style={{ marginTop: 0 }}>Supervisors see attendance for their own hotels only, and sign it off. Invite them under Settings with the Supervisor role.</p>
          {sups.map((s) => {
            const on = links.some((l) => l.profile_id === s.id && l.hotel_id === h.id);
            return (
              <label key={s.id} className="row" style={{ padding: '10px 0' }}>
                <input type="checkbox" checked={on} onChange={async () => {
                  try { await setSupervisor(supabase(), s.id, h.id, !on); await done(on ? `${s.full_name} no longer supervises this hotel.` : `${s.full_name} now supervises this hotel.`); }
                  catch (x) { setMsg({ error: (x as Error).message }); }
                }} /> {s.full_name} <span className="muted">{s.email}</span>
              </label>
            );
          })}
          {sups.length === 0 && <p className="muted">No supervisor logins yet.</p>}
        </div>
      )}
    </>
  );
}
