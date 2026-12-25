import { endPost, getHotel, listJobRoles, listPosts, listShifts, savePost, type HotelPost, type JobRole, type ShiftTemplate } from '@workforce/api';
import { Button, Input, Loading, Message, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, dubaiToday, postInputSchema } from '@workforce/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Chips } from '../../../lib/chips';

/** Add or change a post: which job, how many people, which shift and which days. */
export default function PostForm() {
  const { hotel, id } = useLocalSearchParams<{ hotel: string; id?: string }>();
  const [jobs, setJobs] = useState<JobRole[] | null>(null);
  const [shifts, setShifts] = useState<ShiftTemplate[]>([]);
  const [post, setPost] = useState<HotelPost | null>(null);
  const [department, setDepartment] = useState('');
  const [job, setJob] = useState<string | null>(null);
  const [shift, setShift] = useState<string | null>(null);
  const [count, setCount] = useState('1');
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5, 6, 7]);
  const [fixed, setFixed] = useState(true); // the same days every week; other hotels pick them in the weekly schedule
  const [outdoor, setOutdoor] = useState<'no' | 'yes'>('no');
  const [area, setArea] = useState('');
  const [uniform, setUniform] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const db = supabase();
    Promise.all([listJobRoles(db), listShifts(db), id ? listPosts(db, hotel) : Promise.resolve([] as HotelPost[]), getHotel(db, hotel)]).then(([j, s, ps, h]) => {
      setFixed(h?.fixed_week ?? true);
      setJobs(j);
      setShifts(s.filter((x) => !x.hotel_id || x.hotel_id === hotel));
      const p = ps.find((x) => x.id === id);
      if (p) {
        setPost(p); setDepartment(p.department); setJob(p.job_role_id); setShift(p.shift_template_id);
        setCount(String(p.count_needed)); if (p.weekdays.length) setDays(p.weekdays); setOutdoor(p.is_outdoor ? 'yes' : 'no');
        setArea(p.area_note ?? ''); setUniform(p.uniform_note ?? '');
      }
    }).catch((e) => setError(e.message));
  }, [hotel, id]);
  if (!jobs) return error ? <Screen><Message error={error} /></Screen> : <Loading />;

  return (
    <Screen>
      <Title sub="Shows on the roster as places to fill">{post ? 'Edit post' : 'Add post'}</Title>
      <Chips label="Job" options={jobs.map((j) => ({ value: j.id, label: j.name }))} value={job}
        onChange={(v) => { setJob(v); if (!department) setDepartment(jobs.find((j) => j.id === v)?.name ?? ''); }} />
      <Input label="Department" value={department} onChangeText={setDepartment} placeholder="Rooms, Banquets, Lobby…" />
      <Chips label="Shift" value={shift} onChange={setShift}
        options={shifts.map((s) => ({ value: s.id, label: `${s.name} ${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)}` }))} />
      <T style={{ color: colors.textSecondary, marginTop: -8, marginBottom: 16 }}>Need other times? Add a shift under Clients, Shift times.</T>
      <Input label="People needed" value={count} onChangeText={setCount} keyboardType="number-pad" />
      {fixed ? <Chips label="Days" options={WEEKDAY_SHORT.map((d, i) => ({ value: i + 1, label: d }))} value={days}
        onChange={(d) => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort())} />
        : <T style={{ color: colors.textSecondary, marginBottom: 16 }}>The days are picked in the weekly schedule.</T>}
      <Chips label="Outdoor work (summer midday rules apply)" options={[{ value: 'no', label: 'Indoor' }, { value: 'yes', label: 'Outdoor' }]}
        value={outdoor} onChange={setOutdoor} />
      <Input label="Where in the hotel (optional)" value={area} onChangeText={setArea} />
      <Input label="Uniform (optional)" value={uniform} onChangeText={setUniform} />
      <Message error={error} />
      <Button label={post ? 'Save post' : 'Add post'} busy={busy} onPress={async () => {
        setError(null);
        const parsed = postInputSchema.safeParse({
          department, job_role_id: job ?? '', shift_template_id: shift ?? '', count_needed: count, weekdays: days,
          is_outdoor: outdoor === 'yes', area_note: area, uniform_note: uniform,
          required_skill_ids: post?.required_skill_ids ?? [], language_ids: post?.language_ids ?? [],
        });
        if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the form'); return; }
        setBusy(true);
        try { await savePost(supabase(), hotel, parsed.data, post?.id); router.back(); }
        catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
      }} />
      {post && (
        <Button label="Stop this post from tomorrow" kind="quiet" onPress={async () => {
          try { await endPost(supabase(), post.id, dubaiToday()); router.back(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
        }} />
      )}
      <Button label="Cancel" kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
