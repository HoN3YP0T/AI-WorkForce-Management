import { inviteStaff, listInvites, listProfiles, setProfileAccess, type Profile, type StaffInvite } from '@workforce/api';
import { Button, Card, Input, Message, Screen, T, Title, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { ROLES, ROLE_LABELS, inviteInputSchema, type Role } from '@workforce/validation';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { Chips } from '../../../lib/chips';

const OFFICE_ROLES = ROLES.filter((r) => r !== 'employee');

/** Office logins: invite someone with a role, change a role, switch a login off. Owner only. */
export default function Logins() {
  const { profile: me } = useAuth();
  const [people, setPeople] = useState<Profile[]>([]);
  const [invites, setInvites] = useState<StaffInvite[]>([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('operations');
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const load = useCallback(async () => {
    const db = supabase();
    const [p, i] = await Promise.all([listProfiles(db), listInvites(db)]);
    setPeople(p); setInvites(i.filter((x) => !x.used_at));
  }, []);
  useEffect(() => { load().catch((e) => setError(e.message)); }, [load]);
  if (me?.role !== 'owner') return <Screen><Message error="Only the owner can manage logins." /></Screen>;
  const change = async (id: string, c: { role?: Role; active?: boolean }) => {
    setError(null);
    try { await setProfileAccess(supabase(), id, c); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <Screen>
      <Title sub="Who can use Workforce Ops and the website">Office logins</Title>
      <Card>
        <T style={{ fontSize: 20, fontWeight: '600', marginBottom: 8 }}>Invite someone</T>
        <Input label="Full name" value={name} onChangeText={setName} autoCapitalize="words" />
        <Input label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
        <Chips label="Role" options={OFFICE_ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))} value={role} onChange={setRole} />
        <Button label="Invite" onPress={async () => {
          setError(null); setOk(null);
          const parsed = inviteInputSchema.safeParse({ full_name: name, email, role });
          if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the form'); return; }
          try {
            await inviteStaff(supabase(), parsed.data);
            setOk(`Invited. Ask ${parsed.data.full_name} to open the Workforce Ops website and choose "First time? Create account" with ${parsed.data.email}.`);
            setName(''); setEmail(''); await load();
          } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
        }} />
        <T style={{ color: colors.textSecondary, marginTop: 8 }}>Owner, HR and Accountant set up a two-step code at their first login. Staff use MyWorkforce with the email on their staff record and need no invite.</T>
      </Card>
      <Message error={error} ok={ok} />
      {people.map((p) => (
        <Card key={p.id}>
          <T style={{ fontSize: 18, fontWeight: '600' }}>{p.full_name}</T>
          <T style={{ color: colors.textSecondary }}>{`${p.email} · ${ROLE_LABELS[p.role]}${p.active ? '' : ' · switched off'}`}</T>
          {p.id !== me.id && (
            open === p.id ? (
              <View style={{ marginTop: 12 }}>
                <Chips label="Role" options={OFFICE_ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))} value={p.role} onChange={(r) => change(p.id, { role: r })} />
                <Button label={p.active ? 'Switch login off' : 'Switch login on'} kind="quiet" onPress={() => change(p.id, { active: !p.active })} />
                <Button label="Done" kind="plain" onPress={() => setOpen(null)} />
              </View>
            ) : <Button label="Change" kind="quiet" onPress={() => setOpen(p.id)} />
          )}
        </Card>
      ))}
      {invites.length > 0 && (
        <Card>
          <T style={{ fontWeight: '700', marginBottom: 4 }}>Invited, not signed up yet</T>
          {invites.map((i) => <T key={i.id} style={{ color: colors.textSecondary }}>{`${i.full_name} (${i.email}), ${ROLE_LABELS[i.role]}`}</T>)}
        </Card>
      )}
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
