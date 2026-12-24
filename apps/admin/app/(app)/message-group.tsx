import { listHotels, listJobRoles, messageReads, messageStaff, remindMessage, staffIds, type Hotel, type JobRole, type MessageRead } from '@workforce/api';
import { Button, Input, Message, Screen, SearchBox, SectionLabel, SmallButton, T, Title, fontSemi, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { dubaiDate, dubaiTime, formatDate } from '@workforce/validation';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

const flip = (id: string) => (x: Set<string>) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; };
type Who = 'all' | 'job' | 'hotel' | 'picked';

/** Message a group of staff. It shows in their MyWorkforce, and here you see who has read it. */
export default function MessageGroup() {
  const { ids: idsParam, title: titleParam, body: bodyParam } = useLocalSearchParams<{ ids?: string; title?: string; body?: string }>();
  const pickedIds = useMemo(() => (idsParam ?? '').split(',').filter(Boolean), [idsParam]);
  const [who, setWho] = useState<Who>(pickedIds.length ? 'picked' : 'all');
  const [to, setTo] = useState<string[]>([]);
  const [jobs, setJobs] = useState<JobRole[]>([]);
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [jobIds, setJobIds] = useState<Set<string>>(new Set());
  const [hotelIds, setHotelIds] = useState<Set<string>>(new Set());
  const [find, setFind] = useState('');
  // Today can bring words that are already written.
  const [title, setTitle] = useState(titleParam ?? '');
  const [body, setBody] = useState(bodyParam ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [past, setPast] = useState<MessageRead[]>([]);

  useEffect(() => {
    const db = supabase();
    Promise.all([listJobRoles(db), listHotels(db, { activeOnly: true }), messageReads(db)])
      .then(([j, h, g]) => { setJobs(j); setHotels(h); setPast(g); })
      .catch((e) => setError(e.message));
  }, []);
  // The database works out who is in the group, so it is right for any number of staff.
  useEffect(() => {
    if (who === 'picked') return setTo(pickedIds);
    let stale = false;
    setTo([]);
    const db = supabase();
    const ask = who === 'all' ? staffIds(db, {}) : Promise.all(who === 'hotel' ? [...hotelIds].map((hotelId) => staffIds(db, { hotelId }))
      : [...jobIds].map((jobId) => staffIds(db, { jobId }))).then((x) => [...new Set(x.flat())]);
    ask.then((ids) => { if (!stale) setTo(ids); }).catch((e) => { if (!stale) setError(e.message); });
    return () => { stale = true; };
  }, [who, hotelIds, jobIds, pickedIds]);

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
        {chip(who === 'hotel', 'At hotels this week', () => setWho('hotel'), 'h')}
      </View>
      {who === 'job' && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
          {jobs.map((j) => chip(jobIds.has(j.id), j.name, () => setJobIds(flip(j.id)), j.id))}
        </View>
      )}
      {who === 'hotel' && (
        <View style={{ marginTop: 12, gap: 10 }}>
          {hotels.length > 9 && <View style={{ flexDirection: 'row' }}><SearchBox value={find} onChange={setFind} placeholder={`Find one of ${hotels.length} hotels`} /></View>}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {hotels.filter((h) => hotelIds.has(h.id) || `${h.name} ${h.short_name}`.toLowerCase().includes(find.trim().toLowerCase()))
              .map((h) => chip(hotelIds.has(h.id), h.short_name, () => setHotelIds(flip(h.id)), h.id))}
          </View>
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
          setPast(await messageReads(supabase()));
        } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
      }} />
      <Message error={error} ok={ok} />
      {past.length > 0 && (
        <>
          <SectionLabel style={{ marginTop: 18 }}>Sent before</SectionLabel>
          {past.slice(0, 10).map((m) => <Past key={m.id} m={m} onRemind={async () => {
            setError(null); setOk(null);
            try { const n = await remindMessage(supabase(), m.id); setPast(await messageReads(supabase())); setOk(`Reminded ${n} ${n === 1 ? 'person' : 'people'} about "${m.title}".`); }
            catch (e) { setError(e instanceof Error ? e.message : String(e)); }
          }} />)}
        </>
      )}
    </Screen>
  );
}

/** One message sent before: how many have read it, who has not, and one reminder for them. */
function Past({ m, onRemind }: { m: MessageRead; onRemind: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const left = m.reached_count - m.read_count;
  const recent = !!m.reminded_at && Date.now() - new Date(m.reminded_at).getTime() < 3600_000;
  return (
    <View style={{ backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 10 }}>
      <T style={{ fontFamily: fontSemi, fontSize: 16.5 }}>{m.title}</T>
      <T style={{ color: colors.textSecondary, fontSize: 14 }}>{`${formatDate(dubaiDate(m.created_at)).replace(/ \d{4}$/, '')}, ${dubaiTime(m.created_at)}`}</T>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 12, marginBottom: 6 }}>
        <T style={{ fontFamily: fontSemi, fontSize: 14.5 }}>{`Read by ${m.read_count.toLocaleString('en-US')} of ${m.reached_count.toLocaleString('en-US')}`}</T>
        {left === 0 && <T style={{ fontFamily: fontSemi, fontSize: 14.5, color: colors.good }}>Everyone</T>}
      </View>
      <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.quiet, overflow: 'hidden' }}>
        <View style={{ height: 8, borderRadius: 4, backgroundColor: left ? colors.main : colors.good, width: `${m.reached_count ? (m.read_count / m.reached_count) * 100 : 0}%` }} />
      </View>
      {open && <T style={{ fontSize: 14.5, marginTop: 10 }}>{`Not read: ${m.unread.join(', ')}${left > m.unread.length ? ` and ${left - m.unread.length} more` : ''}`}</T>}
      {left > 0 && (
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
          <View style={{ flex: 1 }}><SmallButton kind="quiet" label={open ? 'Hide names' : `${left} not read`} onPress={() => setOpen(!open)} /></View>
          <View style={{ flex: 1 }}><SmallButton label={recent ? 'Reminded' : `Remind ${left}`} busy={busy} disabled={recent} onPress={async () => { setBusy(true); await onRemind(); setBusy(false); }} /></View>
        </View>
      )}
    </View>
  );
}
