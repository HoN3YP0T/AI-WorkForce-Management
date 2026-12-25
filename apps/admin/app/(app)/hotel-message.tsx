import {
  FREE_GROUPS, MessageBoard, daysText, giveWhy, hotelReply, jobText, messageContext, messageExamples, notReached, plannedText, shortDay, stillMissing, whatsappLink,
  type FreePerson, type Hotel, type HotelOrder, type SentOrder,
} from '@workforce/api';
import { Avatar, Button, DarkTitle, DarkTop, Input, Loading, Message, SectionLabel, Sheet, SmallButton, T, Tick, fontBody, fontHead, fontSemi, supabase, useAuth, usePagePadding } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { addDays, type ReadContext } from '@workforce/validation';
import { router } from 'expo-router';
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Linking, Pressable, ScrollView, Share, StyleSheet, Switch, TextInput, View } from 'react-native';
import { HotelPicker } from '../../components/hotel-picker';
import { Chips } from '../../lib/chips';
import { readTime } from '../../lib/time';

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** Paste what a hotel wrote on WhatsApp, look at who it found, send. The answer for the hotel comes ready too. */
export default function HotelMessage() {
  const { profile } = useAuth();
  const pad = usePagePadding();
  const [ctx, setCtx] = useState<ReadContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { messageContext(supabase()).then(setCtx).catch((e) => setError(e instanceof Error ? e.message : String(e))); }, []);
  if (profile && !['owner', 'operations'].includes(profile.role)) return <View style={[s.page, pad]}><Message error="Only the owner or operations can give duties." /></View>;
  if (error) return <View style={[s.page, pad]}><Message error={error} /></View>;
  return ctx && profile ? <Board ctx={ctx} owner={profile.role === 'owner'} /> : <Loading />;
}

function Board({ ctx, owner }: { ctx: ReadContext; owner: boolean }) {
  const pad = usePagePadding();
  const board = useMemo(() => new MessageBoard(supabase(), ctx, owner), [ctx, owner]);
  const st = useSyncExternalStore(board.subscribe, board.get, board.get);
  const [text, setText] = useState('');
  const [send, setSend] = useState(true);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<SentOrder[] | null>(null);
  const read = (t: string) => { setText(t); board.read(t); };
  // Pasted text comes in one piece, so it is read at once; typed text waits for the button.
  const typed = (t: string) => { setText(t); if (t.length - text.length > 12) board.read(t); };

  if (sent) return <Sent sent={sent} ctx={ctx} now={send} onNext={() => { setSent(null); setText(''); board.clear(); }} />;

  const with_ = st.orders.filter((o) => o.hotelId);
  const picked = with_.reduce((a, o) => a + o.picked.length, 0);
  const duties = with_.reduce((a, o) => a + o.picked.length * o.dates.length, 0);
  const looking = with_.some((o) => !o.people);
  const over = st.orders.some((o) => o.people?.some((x) => x.kind === 'limit' && o.picked.includes(x.employee_id)));

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[s.page, { paddingBottom: 24 }]}>
        <DarkTop style={{ marginHorizontal: -20, marginBottom: 14 }}><DarkTitle title="Hotel’s message" sub="Paste it, and the people are ready" onBack={() => router.back()} /></DarkTop>
        <TextInput multiline value={text} onChangeText={typed} accessibilityLabel="Message from the hotel" placeholder={`Paste it here, for example:\n${messageExamples(ctx)[0]?.text ?? ''}`}
          placeholderTextColor={colors.textSecondary} style={s.box} textAlignVertical="top" maxLength={6000} />
        {!st.read ? (
          <>
            <SectionLabel style={{ marginTop: 16 }}>Try one</SectionLabel>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{messageExamples(ctx).map((x) => <SmallButton key={x.label} kind="tint" label={x.label} onPress={() => read(x.text)} />)}</View>
          </>
        ) : <View style={{ marginTop: 10, alignSelf: 'flex-start' }}><SmallButton kind="quiet" icon="refresh" label="Read it again" disabled={!text.trim()} onPress={() => read(text)} /></View>}

        {st.read && st.orders.length === 0 && (
          <View style={[s.card, { gap: 10 }]}>
            <T style={{ fontFamily: fontSemi, fontSize: 17 }}>No request for staff in this message</T>
            <T style={{ color: colors.textSecondary }}>It looks for a number and a job, such as “6 waiters”. You can also fill it in yourself.</T>
            <SmallButton kind="tint" label="Fill it in myself" onPress={() => board.add()} />
          </View>
        )}
        {st.cancels && st.orders.length > 0 && <Note warn>This message may be about cancelling staff. Read it again before you send anyone.</Note>}
        {st.notes.length > 0 && <Note>{`The message also mentions ${st.notes.join(', ')}. The program cannot check that, so look at it yourself.`}</Note>}
        {st.orders.map((o) => <Order key={o.key} o={o} ctx={ctx} board={board} />)}
        {over && <View style={{ marginTop: 16 }}><Input label="Somebody goes over a limit. Write why." value={st.reason} onChangeText={(v) => board.setReason(v)} /></View>}
        {st.orders.length > 0 && <View style={{ marginTop: 14, alignSelf: 'flex-start' }}><SmallButton kind="quiet" icon="add" label="Add another request" onPress={() => board.add()} /></View>}
      </ScrollView>
      <View style={[s.bar, { paddingBottom: pad.paddingBottom - 8 }]}>
        {!st.read ? <Button label="Find the people" disabled={!text.trim()} onPress={() => read(text)} /> : (
          <>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <T style={{ fontFamily: fontSemi, flex: 1 }}>{looking ? 'Looking for people' : with_.length < st.orders.length ? 'Choose the hotel' : `${plural(picked, 'person', 'people')} ready`}</T>
              <T style={{ color: colors.textSecondary, marginRight: 8 }}>Send now</T>
              <Switch value={send} onValueChange={setSend} trackColor={{ true: colors.main, false: colors.disabled }} thumbColor={send ? colors.highlight : '#fff'} accessibilityLabel="Send to staff now" />
            </View>
            <Button label={duties === 0 ? 'Nobody is ticked' : send ? `Send ${plural(duties, 'duty', 'duties')}` : `Save ${plural(duties, 'draft', 'drafts')}`} disabled={looking || duties === 0 || board.needsReason()} busy={busy}
              onPress={async () => { setBusy(true); try { setSent(await board.send(send)); } finally { setBusy(false); } }} />
          </>
        )}
      </View>
    </View>
  );
}

function Note({ warn, children }: { warn?: boolean; children: ReactNode }) {
  return (
    <View style={[s.card, { flexDirection: 'row', gap: 10 }, warn && { backgroundColor: colors.warningSoft }]}>
      <Ionicons name={warn ? 'warning-outline' : 'information-circle-outline'} size={20} color={warn ? colors.warning : colors.main} />
      <T style={{ flex: 1, color: warn ? colors.warning : colors.text }}>{children}</T>
    </View>
  );
}

function Order({ o, ctx, board }: { o: HotelOrder; ctx: ReadContext; board: MessageBoard }) {
  const [edit, setEdit] = useState(false);
  const job = ctx.jobs.find((j) => j.id === o.jobId)?.name ?? null;
  const place = ctx.hotels.find((h) => h.id === o.hotelId);
  const people = o.people ?? [];
  // Who was picked first stays on top, so nobody jumps away when a tick is taken off.
  const [first, setFirst] = useState<string[]>([]);
  useEffect(() => { setFirst(o.picked); }, [o.people]); // eslint-disable-line react-hooks/exhaustive-deps
  const top = people.filter((x) => first.includes(x.employee_id)), rest = people.filter((x) => !first.includes(x.employee_id));
  const { missing, movable } = stillMissing(o);
  const row = (x: FreePerson, i: number) => {
    const on = o.picked.includes(x.employee_id);
    return (
      <Pressable key={x.employee_id} accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={() => board.toggle(o.key, x.employee_id)} style={[s.row, i === 0 && { borderTopWidth: 0 }]}>
        <Tick on={on} />
        <Avatar name={x.full_name} size={38} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T style={{ fontFamily: fontSemi }}>{x.full_name}</T>
          <T style={{ fontSize: 13.5, color: x.kind !== 'free' || !x.fits ? colors.warning : colors.textSecondary }}>{o.jobId ? x.reason : `${x.job}. ${x.reason}`}</T>
        </View>
      </Pressable>
    );
  };

  return (
    <View style={s.card}>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}>
          <T style={{ fontFamily: fontHead, fontSize: 21 }}>{`${o.count} ${jobText(job, o.count)}`}</T>
          <T style={{ color: colors.textSecondary, marginTop: 2 }}>{`${place ? `${place.name}\n` : ''}${daysText(o.dates)}, ${o.start} to ${o.end}`}</T>
        </View>
        <SmallButton kind="quiet" label="Change" onPress={() => setEdit(true)} />
      </View>
      {o.check.length > 0 && (
        <View style={s.check}>{o.check.map((c) => <T key={c} style={{ color: colors.warning, fontSize: 14.5 }}>{`⚠ ${c}.`}</T>)}</View>
      )}
      {!place ? (
        <View style={{ marginTop: 14 }}>
          <T style={{ color: colors.warning, marginBottom: 8 }}>Which hotel wrote this?</T>
          <HotelPicker hotels={ctx.hotels as Hotel[]} value={null} onChange={(id) => board.change(o.key, { hotelId: id })} />
        </View>
      ) : o.error ? <Message error={o.error} /> : !o.people ? <T style={{ color: colors.textSecondary, marginTop: 14 }}>Looking for the best free people</T> : (
        <View style={{ marginTop: 12 }}>
          <T style={{ fontFamily: fontSemi, color: missing ? colors.warning : colors.good }}>{missing ? `${o.picked.length} of ${o.count} picked.${rest.length ? '' : ' Nobody else can come then. Try another time or another job.'}` : `✓ ${o.picked.length} of ${o.count} picked`}</T>
          {o.planned ? <T style={{ color: colors.textSecondary, fontSize: 14, marginTop: 4 }}>{plannedText(o, ctx.today)}</T> : null}
          {movable > 0 && <View style={{ marginTop: 10, alignSelf: 'flex-start' }}><SmallButton kind="tint" icon="swap-horizontal" label={`Move the best ${movable === 1 ? 'one' : movable} here`} onPress={() => board.fill(o.key)} /></View>}
          {top.map(row)}
          {FREE_GROUPS.map((g) => <Group key={g.kind} title={g.title} note={g.note} rows={rest.filter((x) => x.kind === g.kind).map(row)} />)}
        </View>
      )}
      <Edit open={edit} onClose={() => setEdit(false)} o={o} ctx={ctx} board={board} />
    </View>
  );
}

const FIRST = 3;
function Group({ title, note, rows }: { title: string; note?: string; rows: ReactNode[] }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: colors.line, marginTop: 12, paddingTop: 12 }}>
      <T style={{ fontFamily: fontSemi }}>{title}</T>
      {note ? <T style={{ color: colors.textSecondary, fontSize: 14 }}>{note}</T> : null}
      {all ? rows : rows.slice(0, FIRST)}
      {!all && rows.length > FIRST && (
        <Pressable accessibilityRole="button" onPress={() => setAll(true)} style={{ minHeight: 44, justifyContent: 'center' }}><T style={{ fontFamily: fontSemi, color: colors.main }}>{`Show ${rows.length - FIRST} more`}</T></Pressable>
      )}
    </View>
  );
}

function Edit({ open, onClose, o, ctx, board }: { open: boolean; onClose: () => void; o: HotelOrder; ctx: ReadContext; board: MessageBoard }) {
  const [time, setTime] = useState({ start: o.start, end: o.end });
  useEffect(() => { if (open) setTime({ start: o.start, end: o.end }); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const start = readTime(time.start), end = readTime(time.end);
  const good = !!start && !!end && start !== end;
  const done = () => { if (good && (start !== o.start || end !== o.end)) board.change(o.key, { start, end }); onClose(); };
  const count = (n: number) => { if (n >= 1 && n <= 100) board.change(o.key, { count: n }); };
  const days = [...new Set([...Array.from({ length: 14 }, (_, i) => addDays(ctx.today, i)), ...o.dates])].sort();
  return (
    <Sheet open={open} onClose={done} title="Change the request">
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <T style={{ fontFamily: fontSemi, fontSize: 17 }}>How many</T>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Step icon="remove" label="One less" onPress={() => count(o.count - 1)} />
          <T style={{ fontFamily: fontHead, fontSize: 24, minWidth: 44, textAlign: 'center' }}>{o.count}</T>
          <Step icon="add" label="One more" onPress={() => count(o.count + 1)} />
        </View>
      </View>
      <Chips label="Job" options={[...ctx.jobs.map((j) => ({ value: j.id, label: j.name })), { value: '', label: 'Any job' }]} value={o.jobId ?? ''} onChange={(v) => board.change(o.key, { jobId: v || null })} />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}><Input label="Starts" value={time.start} onChangeText={(v) => setTime({ ...time, start: v })} keyboardType="numbers-and-punctuation" maxLength={5} /></View>
        <View style={{ flex: 1 }}><Input label="Ends" value={time.end} onChangeText={(v) => setTime({ ...time, end: v })} keyboardType="numbers-and-punctuation" maxLength={5} /></View>
      </View>
      {!good && <T style={{ color: colors.warning, marginBottom: 12 }}>Write the times like 18:00 and 02:00.</T>}
      <Chips label="Days" options={days.map((d) => ({ value: d, label: shortDay(d, ctx.today) }))} value={o.dates}
        onChange={(d) => { const x = o.dates.includes(d) ? o.dates.filter((y) => y !== d) : [...o.dates, d].sort(); if (x.length && x.length <= 14) board.change(o.key, { dates: x }); }} />
      <T style={{ fontSize: 14, color: colors.textSecondary, marginBottom: 6 }}>Hotel</T>
      <HotelPicker hotels={ctx.hotels as Hotel[]} value={o.hotelId} onChange={(id) => board.change(o.key, { hotelId: id })} />
      <View style={{ height: 10 }} />
      <Button label="Done" disabled={!good} onPress={done} />
      <View style={{ height: 8 }} />
      <Button label="Remove this request" kind="quiet" onPress={() => { onClose(); board.remove(o.key); }} />
    </Sheet>
  );
}
function Step({ icon, label, onPress }: { icon: 'add' | 'remove'; label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={s.step}><Ionicons name={icon} size={20} color={colors.main} /></Pressable>;
}

function Sent({ sent, ctx, now, onNext }: { sent: SentOrder[]; ctx: ReadContext; now: boolean; onNext: () => void }) {
  const pad = usePagePadding();
  const duties = sent.reduce((a, x) => a + (x.result?.duties ?? 0), 0);
  const moved = sent.reduce((a, x) => a + (x.result?.moved ?? 0), 0);
  const quiet = notReached(sent.flatMap((x) => (x.result ? [x.result] : [])));
  const failed = sent.flatMap((x) => (x.error ? [`${x.hotel}: ${x.error}`] : (x.result?.people ?? []).filter((p) => p.failed.length).map((p) => `${p.full_name}: ${giveWhy(p)}`)));
  return (
    <ScrollView style={{ backgroundColor: colors.background }} keyboardShouldPersistTaps="handled" contentContainerStyle={[s.page, pad]}>
      <View style={{ alignItems: 'center' }}>
        <View style={s.doneMark}><Ionicons name="checkmark" size={40} color={colors.highlight} /></View>
        <T style={{ fontFamily: fontHead, fontSize: 26, marginTop: 12 }}>{`${plural(duties, 'duty', 'duties')} ${now ? 'sent' : 'saved as drafts'}`}</T>
        <T style={{ color: colors.textSecondary, marginTop: 4, textAlign: 'center' }}>
          {now ? 'Staff see it in MyWorkforce now.' : 'Send them from the roster when you are ready.'}
          {moved > 0 ? ` ${plural(moved, 'person was', 'people were')} moved here, and ${moved === 1 ? 'the old place is' : 'the old places are'} empty now.` : ''}
        </T>
      </View>
      {quiet ? <T style={{ color: colors.warning, fontFamily: fontSemi, marginTop: 14 }}>{quiet}</T> : null}
      {failed.length > 0 && (
        <View style={[s.card, { backgroundColor: colors.warningSoft }]}>{failed.map((f) => <T key={f} style={{ color: colors.warning, paddingVertical: 2 }}>{f}</T>)}</View>
      )}
      {[...new Set(sent.map((x) => x.order.hotelId!))].map((id) => {
        const mine = sent.filter((x) => x.order.hotelId === id), text = hotelReply(mine);
        return text ? <Reply key={id} hotel={mine[0]!.hotel} phone={ctx.hotels.find((h) => h.id === id)?.contact_phone} text={text} /> : null;
      })}
      <View style={{ gap: 10, marginTop: 18 }}>
        <Button label="Read another message" kind="plain" onPress={onNext} />
        <Button label="Back to Today" kind="quiet" onPress={() => router.back()} />
      </View>
    </ScrollView>
  );
}

/** The answer for the hotel. It can be changed before it is sent. */
function Reply({ hotel, phone, text }: { hotel: string; phone?: string | null; text: string }) {
  const [v, setV] = useState(text);
  return (
    <View style={s.card}>
      <T style={{ fontFamily: fontSemi, fontSize: 17, marginBottom: 10 }}>{`Answer for ${hotel}`}</T>
      <TextInput multiline value={v} onChangeText={setV} accessibilityLabel={`Answer for ${hotel}`} style={[s.box, { minHeight: Math.min(480, 34 + v.split('\n').reduce((a, l) => a + Math.max(1, Math.ceil(l.length / 30)), 0) * 22) }]} textAlignVertical="top" />
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
        <View style={{ flex: 1 }}><Button label="Open in WhatsApp" onPress={() => { void Linking.openURL(whatsappLink(phone, v)); }} /></View>
        <Pressable accessibilityRole="button" accessibilityLabel="Share the answer another way" onPress={() => { Share.share({ message: v }).catch(() => {}); }} style={s.share}><Ionicons name="share-social-outline" size={22} color={colors.main} /></Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  page: { paddingHorizontal: 20 },
  box: { minHeight: 118, borderRadius: 20, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.background, color: colors.text, padding: 14, fontSize: 16, lineHeight: 22, fontFamily: fontBody },
  card: { backgroundColor: colors.card, borderRadius: 22, padding: 16, marginTop: 14 },
  check: { backgroundColor: colors.warningSoft, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, marginTop: 12, gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 58, paddingVertical: 9, borderTopWidth: 1, borderTopColor: colors.line },
  step: { width: 46, height: 46, borderRadius: 15, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' },
  bar: { backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line, paddingHorizontal: 16, paddingTop: 12 },
  share: { width: 56, borderRadius: 18, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center' },
  doneMark: { width: 80, height: 80, borderRadius: 26, backgroundColor: colors.main, alignItems: 'center', justifyContent: 'center' },
});
