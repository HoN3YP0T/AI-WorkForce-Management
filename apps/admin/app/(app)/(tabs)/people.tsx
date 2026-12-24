import { documentsPage, listJobRoles, staffIds, staffPage, type Employee, type JobRole } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Avatar, DarkTitle, DarkTop, IconButton, ListCard, Message, SearchBox, Segments, SmallButton, T, Tick, fontSemi, supabase, useAuth } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, addDays, dubaiToday, isoWeekday } from '@workforce/validation';
import { router, useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';

const t = strings('en');

/** People: find a staff member fast, or pick many to change or message at once. */
export default function People() {
  const { profile } = useAuth();
  const [search, setSearch] = useState('');
  const focused = useIsFocused();
  const [jobs, setJobs] = useState<JobRole[]>([]);
  const [job, setJob] = useState('');
  const [free, setFree] = useState(''); // a day: only people who can still take a duty then
  const [rows, setRows] = useState<Employee[] | null>(null);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1); // 50 people a page, so the phone never draws 1,000 rows at once
  const [expiring, setExpiring] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const seesDocs = profile && ['owner', 'hr', 'operations'].includes(profile.role);
  const canBulk = profile && ['owner', 'hr', 'operations', 'accountant'].includes(profile.role);

  useEffect(() => {
    let stale = false;
    const h = setTimeout(() => {
      staffPage(supabase(), { search, jobId: job, freeOn: free }, pages - 1, 50).then((d) => {
        if (stale) return;
        setTotal(d.total);
        setRows((old) => (pages === 1 ? d.rows : [...(old ?? []), ...d.rows]));
      }).catch((e) => { if (!stale) setError(e.message); });
    }, 250);
    return () => { stale = true; clearTimeout(h); };
  }, [search, job, free, pages]);

  useEffect(() => {
    if (seesDocs) documentsPage(supabase(), { days: 30 }, 0, 1).then((d) => setExpiring(d.total)).catch(() => setExpiring(null));
  }, [seesDocs]);

  useEffect(() => { listJobRoles(supabase()).then(setJobs).catch(() => {}); }, []);

  const toggle = (id: string) => setPicked((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allPicked = total > 0 && picked.size === total;

  const canGive = profile && ['owner', 'operations'].includes(profile.role);
  const today = dubaiToday();
  const days = Array.from({ length: 8 }, (_, i) => addDays(today, i)).map((d, i) => ({ value: d, label: i === 0 ? 'Free today' : i === 1 ? 'Free tomorrow' : `Free ${WEEKDAY_SHORT[isoWeekday(d) - 1]} ${Number(d.slice(8))}` }));
  const change = (next: { search?: string; job?: string; free?: string }) => { if (next.free !== undefined) setFree(next.free); if (next.search !== undefined) setSearch(next.search); if (next.job !== undefined) setJob(next.job); setPages(1); setPicked(new Set()); };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: selecting ? 120 : 28 }}>
        <DarkTop focused={focused}>
          <DarkTitle title={t.people} sub={`${total.toLocaleString('en-US')} ${search || job || free ? 'found' : 'working now'}`}
            right={!selecting && profile && ['owner', 'hr'].includes(profile.role) ? <IconButton dark icon="person-add-outline" label="Add staff" onPress={() => router.push('/staff/new')} /> : null} />
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 14, marginBottom: 12, alignItems: 'center' }}>
            <SearchBox dark value={search} onChange={(x) => change({ search: x })} placeholder={t.search} />
            {canBulk ? <SmallButton kind={selecting ? 'light' : 'dark'} label={selecting ? 'Done' : 'Select'} onPress={() => { if (selecting && free) change({ free: '' }); setSelecting((x) => !x); setPicked(new Set()); }} /> : null}
          </View>
          {jobs.length > 1 && <Segments dark value={job} onChange={(x) => change({ job: x })} options={[{ value: '', label: 'All jobs' }, ...jobs.map((j) => ({ value: j.id, label: j.name }))]} />}
        </DarkTop>
        <View style={{ padding: 20, paddingTop: 16 }}>
          <Message error={error} />
          {seesDocs && !!expiring && !selecting && !search && !job && (
            <Pressable accessibilityRole="button" onPress={() => router.push('/expiring')} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.warningSoft, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 13, marginBottom: 12 }}>
              <T style={{ fontFamily: fontSemi, color: colors.warning, flex: 1 }}>{`${expiring} papers run out in the next 30 days`}</T><T style={{ fontFamily: fontSemi, color: colors.warning }}>See ›</T>
            </Pressable>
          )}
          {selecting && canGive && <View style={{ marginBottom: 14 }}><Segments value={free} onChange={(x) => change({ free: x })} options={[{ value: '', label: 'Everyone' }, ...days]} /></View>}
          {selecting && (
            <Pressable accessibilityRole="button" onPress={() => {
              if (allPicked) return setPicked(new Set());
              staffIds(supabase(), { search, jobId: job, freeOn: free }).then((ids) => setPicked(new Set(ids))).catch((e) => setError(e.message));
            }} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingBottom: 12 }}>
              <Tick on={allPicked} /><T style={{ fontFamily: fontSemi }}>{allPicked ? 'Clear all' : `Select all ${total.toLocaleString('en-US')}`}</T>
            </Pressable>
          )}
          {!rows && !error ? <ActivityIndicator color={colors.main} style={{ paddingVertical: 60 }} /> : (
            <ListCard>
              {rows?.map((e, i) => {
                const on = picked.has(e.id);
                return (
                  <Pressable key={e.id} accessibilityRole={selecting ? 'checkbox' : 'button'} accessibilityState={selecting ? { checked: on } : undefined}
                    onPress={() => (selecting ? toggle(e.id) : router.push(`/staff/${e.id}`))} onLongPress={() => { if (canBulk) { setSelecting(true); toggle(e.id); } }}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 13, paddingHorizontal: 14, paddingVertical: 11, borderTopWidth: i ? 1 : 0, borderTopColor: colors.quiet, backgroundColor: on ? colors.tint : colors.card }}>
                    {selecting ? <Tick on={on} /> : null}
                    <Avatar name={e.full_name} size={44} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <T style={{ fontFamily: fontSemi, fontSize: 16 }}>{e.full_name}</T>
                      <T style={{ color: colors.textSecondary, fontSize: 14 }}>{e.job_roles?.name}</T>
                    </View>
                    <T style={{ color: colors.textSecondary, fontSize: 14 }}>{`ID ${e.staff_no}`}</T>
                  </Pressable>
                );
              })}
              {rows?.length === 0 && <T style={{ color: colors.textSecondary, padding: 16 }}>No staff found.</T>}
            </ListCard>
          )}
          {rows && rows.length < total && <SmallButton kind="quiet" label={`Show more, ${(total - rows.length).toLocaleString('en-US')} left`} onPress={() => setPages(pages + 1)} />}
        </View>
      </ScrollView>
      {selecting && picked.size > 0 && (
        <View style={{ position: 'absolute', left: 16, right: 16, bottom: 96, flexDirection: 'row', alignItems: 'center', gap: 12,
          backgroundColor: colors.main, borderRadius: 20, padding: 12, paddingLeft: 18 }}>
          <T style={{ color: '#fff', fontFamily: fontSemi, flex: 1 }}>{`${picked.size} picked`}</T>
          {canGive ? (
            <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/give-many', params: { ids: [...picked].join(','), day: free } })}
              style={{ backgroundColor: colors.highlight, borderRadius: 14, minHeight: 46, paddingHorizontal: 18, justifyContent: 'center' }}>
              <T style={{ fontFamily: fontSemi, color: colors.main }}>Give a duty</T>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel="Change or message" onPress={() => router.push({ pathname: '/people-bulk', params: { ids: [...picked].join(',') } })}
            style={canGive ? { borderRadius: 14, minHeight: 46, paddingHorizontal: 14, justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.5)' }
              : { backgroundColor: colors.highlight, borderRadius: 14, minHeight: 46, paddingHorizontal: 18, justifyContent: 'center' }}>
            <T style={{ fontFamily: fontSemi, color: canGive ? '#fff' : colors.main }}>{canGive ? 'More' : 'Change or message'}</T>
          </Pressable>
        </View>
      )}
    </View>
  );
}
