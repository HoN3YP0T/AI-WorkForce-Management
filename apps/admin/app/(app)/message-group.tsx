import { listGroupMessages, listHotels, listJobRoles, messageStaff, staffIds, type GroupMessage, type Hotel, type JobRole } from '@workforce/api';
import { Button, Input, ListCard, Message, Screen, SectionLabel, T, Title, fontSemi, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { formatDate } from '@workforce/validation';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

type Who = 'all' | 'job' | 'hotel' | 'picked';

/** Message a group of staff. It shows in their MyWorkforce, like a message from the office. */
export default function MessageGroup() {
  const { ids: idsParam } = useLocalSearchParams<{ ids?: string }>();
  const pickedIds = useMemo(() => (idsParam ?? '').split(',').filter(Boolean), [idsParam]);
  const [who, setWho] = useState<Who>(pickedIds.length ? 'picked' : 'all');
  const [to, setTo] = useState<string[]>([]);
  const [jobs, setJobs] = useState<JobRole[]>([]);
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [jobIds, setJobIds] = useState<Set<string>>(new Set());
  const [hotelId, setHotelId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [past, setPast] = useState<GroupMessage[]>([]);

  useEffect(() => {
    const db = supabase();
    Promise.all([listJobRoles(db), listHotels(db, { activeOnly: true }), listGroupMessages(db)])
      .then(([j, h, g]) => { setJobs(j); setHotels(h); setPast(g); setHotelId(h[0]?.id ?? null); })
      .catch((e) => setError(e.message));
  }, []);
  // The database works out who is in the group, so it is right for any number of staff.
  useEffect(() => {
    if (who === 'picked') return setTo(pickedIds);
    let stale = false;
    setTo([]);
    const db = supabase();
    const ask = who === 'all' ? staffIds(db, {}) : who === 'hotel' ? (hotelId ? staffIds(db, { hotelId }) : Promise.resolve([]))
      : Promise.all([...jobIds].map((jobId) => staffIds(db, { jobId }))).then((x) => x.flat());
    ask.then((ids) => { if (!stale) setTo(ids); }).catch((e) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [who, hotelId, jobIds, pickedIds]);

  const chip = (on: boolean, label: string, onPress: () => void, key: string) => (
    <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress}
      style={{ minHeight: 44, paddingHorizontal: 14, borderRadius: 14, justifyContent: 'center', borderWidth: 1,
        borderColor: on ? colors.main : colors.line, backgroundColor: on ? colors.main : colors.card }}>
      <T style={{ fontFamily: fontSemi, color: on ? '#fff' : colors.text }}>{label}</T>
    </Pressable>
  );

  return (
    <Screen>
      <Title sub="Shows in MyWorkforce">Message a group</Title>
      <SectionLabel>Who gets it</SectionLabel>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {pickedIds.length > 0 && chip(who === 'picked', `The ${pickedIds.length} picked`, () => setWho('picked'), 'p')}
        {chip(who === 'all', 'All staff', () => setWho('all'), 'a')}
        {chip(who === 'job', 'By job', () => setWho('job'), 'j')}
        {chip(who === 'hotel', 'At a hotel this week', () => setWho('hotel'), 'h')}
      </View>
      {who === 'job' && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
          {jobs.map((j) => chip(jobIds.has(j.id), j.name, () => setJobIds((x) => { const n = new Set(x); if (n.has(j.id)) n.delete(j.id); else n.add(j.id); return n; }), j.id))}
        </View>
      )}
      {who === 'hotel' && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
          {hotels.map((h) => chip(h.id === hotelId, h.short_name, () => setHotelId(h.id), h.id))}
        </View>
      )}
      <T style={{ fontFamily: fontSemi, color: colors.main, marginVertical: 14 }}>{`${to.length} ${to.length === 1 ? 'person' : 'people'} will get it`}</T>
      <Input label="Title" value={title} onChangeText={setTitle} maxLength={80} placeholder="for example Uniform check on Friday" />
      <Input label="Message" value={body} onChangeText={setBody} multiline maxLength={1000} style={{ minHeight: 110, textAlignVertical: 'top', backgroundColor: '#fff', borderRadius: 16, padding: 14, fontSize: 17, color: colors.text }} />
      <Button label={`Send to ${to.length}`} busy={busy} disabled={to.length === 0 || title.trim().length < 2 || body.trim().length < 2} onPress={async () => {
        setBusy(true);
        setError(null);
        setOk(null);
        try {
          const r = await messageStaff(supabase(), to, title, body);
          setOk(`Sent to ${r.staff}. ${r.reached} of them have MyWorkforce and see it now.`);
          setTitle('');
          setBody('');
          setPast(await listGroupMessages(supabase()));
        } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
      }} />
      <Message error={error} ok={ok} />
      {past.length > 0 && (
        <>
          <SectionLabel style={{ marginTop: 18 }}>Sent before</SectionLabel>
          <ListCard>
            {past.slice(0, 10).map((m, i) => (
              <View key={m.id} style={{ paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}>
                <T style={{ fontFamily: fontSemi }}>{m.title}</T>
                <T style={{ color: colors.textSecondary, fontSize: 13 }}>{`${formatDate(m.created_at.slice(0, 10))} · ${m.staff_count} staff`}</T>
              </View>
            ))}
          </ListCard>
        </>
      )}
    </Screen>
  );
}
