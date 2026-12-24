'use client';
import { useCallback, useEffect, useState } from 'react';
import { inviteStaff, listInvites, listProfiles, setProfileAccess, type Profile, type StaffInvite } from '@workforce/api';
import { ROLES, ROLE_LABELS, inviteInputSchema, type Role } from '@workforce/validation';
import { useProfile } from '@/components/session';
import { DateText, Field, FormMessage, Select, firstIssue, formObject } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { SettingsTabs } from '@/components/settings-tabs';

const OFFICE_ROLES = ROLES.filter((r) => r !== 'employee');

export default function UsersPage() {
  const me = useProfile();
  const [people, setPeople] = useState<Profile[]>([]);
  const [invites, setInvites] = useState<StaffInvite[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const load = useCallback(async () => {
    const db = supabase();
    const [p, i] = await Promise.all([listProfiles(db), listInvites(db)]);
    setPeople(p);
    setInvites(i.filter((x) => !x.used_at));
  }, []);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);

  if (me.role !== 'owner') return <p className="muted">Only the owner can manage logins.</p>;

  async function invite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setOk(null);
    const form = e.currentTarget;
    const parsed = inviteInputSchema.safeParse(formObject(form));
    if (!parsed.success) return setError(firstIssue(parsed.error));
    try {
      await inviteStaff(supabase(), parsed.data);
      setOk(`Invited. Ask ${parsed.data.full_name} to open this website and choose "First time? Create account" with ${parsed.data.email}.`);
      form.reset();
      await load();
    } catch (x) {
      setError(x instanceof Error ? x.message : String(x));
    }
  }

  async function change(id: string, change: { role?: Role; active?: boolean }) {
    setError(null);
    try {
      await setProfileAccess(supabase(), id, change);
      await load();
    } catch (x) {
      setError(x instanceof Error ? x.message : String(x));
    }
  }

  return (
    <>
      <div className="head"><div><h1>Settings: office logins</h1><p>Who can use Workforce Ops and what they can do.</p></div></div>
      <SettingsTabs />

      <form className="card" onSubmit={invite}>
        <h2>Invite someone to the office team</h2>
        <div className="form" style={{ marginTop: 16 }}>
          <Field label="Full name" name="full_name" required />
          <Field label="Email" name="email" type="email" required />
          <Select label="Role" name="role" options={OFFICE_ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))} />
        </div>
        <FormMessage error={error} ok={ok} />
        <button className="btn dark" style={{ marginTop: 16 }}>Invite</button>
        <p className="muted" style={{ fontSize: 14 }}>Owner, HR and Accountant must also set up a two-step code at their first login. Staff log in to MyWorkforce with the email on their staff record; they do not need an invite.</p>
      </form>

      <section className="card">
        <h2>Office logins</h2>
        <div className="scroll">
          <table className="list">
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Access</th></tr></thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.id}>
                  <td>{p.full_name}</td>
                  <td>{p.email}</td>
                  <td>
                    {p.id === me.id ? ROLE_LABELS[p.role] : (
                      <select aria-label={`Role for ${p.full_name}`} value={p.role} onChange={(e) => change(p.id, { role: e.target.value as Role })}>
                        {OFFICE_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                      </select>
                    )}
                  </td>
                  <td>
                    {p.id === me.id ? <span className="badge good">On</span> : (
                      <button className={p.active ? 'btn quiet' : 'btn plain'} onClick={() => change(p.id, { active: !p.active })}>
                        {p.active ? 'On. Switch off' : 'Off. Switch on'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {invites.length > 0 && (
          <>
            <h2 style={{ marginTop: 24 }}>Invited, not signed up yet</h2>
            <ul>{invites.map((i) => <li key={i.id}>{i.full_name} ({i.email}), {ROLE_LABELS[i.role]}, invited <DateText value={i.created_at.slice(0, 10)} /></li>)}</ul>
          </>
        )}
      </section>
    </>
  );
}
