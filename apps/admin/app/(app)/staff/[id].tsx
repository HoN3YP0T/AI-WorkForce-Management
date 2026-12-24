import { documentLink, employeeWeekDuties, idPhotoLink, setIdPhoto, getEmployee, listDocuments, payLines, removeDuty, staffBalances, staffPay, type Duty, type Employee, type PayCard, type StaffBalances, type StaffDocument } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Avatar, Button, Card, Loading, Message, Row, Screen, T, Title, fontHead, supabase, useAuth } from '@workforce/mobile';
import * as DocumentPicker from 'expo-document-picker';
import { colors } from '@workforce/tokens';
import { DOC_LABELS, addDays, daysBetween, dubaiTime, dubaiToday, formatAed, formatDate, longDay, weekStart } from '@workforce/validation';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Image, Linking, Pressable, View } from 'react-native';

const t = strings('en');

/** Staff record (design: admin-4-staff-record). Housing and bus are Version 2 and not shown. */
export default function StaffRecord() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [e, setE] = useState<Employee | null>(null);
  const [docs, setDocs] = useState<StaffDocument[]>([]);
  const [bal, setBal] = useState<StaffBalances | null>(null);
  const [pay, setPay] = useState<PayCard | null>(null);
  const [duties, setDuties] = useState<Duty[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const { profile } = useAuth();
  const plans = profile?.role === 'owner' || profile?.role === 'operations';
  const hrLike = profile?.role === 'owner' || profile?.role === 'hr';
  const salaryRole = hrLike || profile?.role === 'accountant';

  const load = useCallback(() => {
    const db = supabase();
    getEmployee(db, id).then((x) => {
      setE(x);
      if (x?.photo_path) idPhotoLink(db, x.photo_path).then(setPhoto).catch(() => setPhoto(null));
      else setPhoto(null);
    }).catch((x) => setError(x.message));
    listDocuments(db, id).then(setDocs).catch(() => setDocs([]));
    staffBalances(db, id).then(setBal).catch(() => setBal(null));
    // Pay is for the owner and the accountant only; others get no answer and see nothing.
    staffPay(db, id).then(setPay).catch(() => setPay(null));
    const wk = weekStart(dubaiToday());
    Promise.all([employeeWeekDuties(db, id, wk), employeeWeekDuties(db, id, addDays(wk, 7))])
      .then(([a, b]) => setDuties([...a, ...b].filter((d) => new Date(d.ends_at).getTime() > Date.now())))
      .catch(() => setDuties([]));
  }, [id]);
  // Load again when coming back from Edit, Salary or Give duty.
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (error) return <Screen><Message error={error} /></Screen>;
  if (!e) return <Loading />;
  const phone = e.phone.replace(/\s/g, '');
  const today = dubaiToday();
  const joined = new Date(e.joined_on + 'T00:00:00Z').toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  return (
    <Screen>
      <Title sub={`${e.job_roles?.name ?? ''}, ID ${e.staff_no}, joined ${joined}`}>{e.full_name}</Title>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 14 }}>
        {photo
          ? <Image source={{ uri: photo }} accessibilityLabel={`ID photo of ${e.full_name}`} style={{ width: 72, height: 72, borderRadius: 18 }} />
          : <Avatar name={e.full_name} size={72} />}
        <View style={{ flex: 1 }}>
          <T style={{ color: colors.textSecondary, fontSize: 13 }}>{photo ? 'Photo on their staff ID' : 'No ID photo yet. Their staff ID shows initials.'}</T>
          {hrLike && <Button label={photoBusy ? 'Saving photo' : photo ? 'Change ID photo' : 'Add ID photo'} kind="plain" busy={photoBusy} onPress={async () => {
            const res = await DocumentPicker.getDocumentAsync({ type: ['image/jpeg', 'image/png'], copyToCacheDirectory: true });
            const a = res.canceled ? null : res.assets[0];
            if (!a) return;
            setPhotoBusy(true);
            try {
              const bytes = await (await fetch(a.uri)).arrayBuffer();
              await setIdPhoto(supabase(), e.id, bytes, a.mimeType ?? 'image/jpeg');
              load();
            } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setPhotoBusy(false); }
          }} />}
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 10, marginBottom: 16 }}>
        <View style={{ flex: 1 }}><Button label={t.call} kind="plain" onPress={() => Linking.openURL(`tel:${phone}`)} /></View>
        <View style={{ flex: 1 }}><Button label={t.message} kind="plain" onPress={() => Linking.openURL(`sms:${phone}`)} /></View>
      </View>
      {bal && (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {bal.owed_fils !== null && (
            <Card style={{ flex: 1 }}>
              <T style={{ color: colors.textSecondary }}>Owes</T>
              <T style={{ fontFamily: fontHead, fontSize: 28 }}>{formatAed(Math.max(0, bal.owed_fils))}</T>
            </Card>
          )}
          <Card style={{ flex: 1 }}>
            <T style={{ color: colors.textSecondary }}>{t.leaveLeft}</T>
            <T style={{ fontFamily: fontHead, fontSize: 28 }}>{`${Number.isInteger(bal.annual_leave_left) ? bal.annual_leave_left : bal.annual_leave_left.toFixed(1)} days`}</T>
          </Card>
        </View>
      )}
      {bal?.on_leave_today && <T style={{ color: colors.warning, fontWeight: '600', marginBottom: 10 }}>⚠ On leave today</T>}
      {pay && (
        <Card>
          <T style={{ fontSize: 20, fontWeight: '600', marginBottom: 4 }}>{`Pay, ${pay.month_name}${pay.so_far ? ' so far' : ''}`}</T>
          {payLines(pay).map((l, i) => (
            <Row key={i} label={l.label} warn={l.sign === '-'} value={`${l.sign === '-' ? '− ' : l.sign === '+' ? '+ ' : ''}${formatAed(l.fils)}`} />
          ))}
          <Row label={pay.paid ? 'Paid' : 'To pay'} value={`AED ${formatAed(pay.result.net_fils)}`} />
        </Card>
      )}
      {plans && e.status === 'active' && <Button label="Give duty" onPress={() => router.push({ pathname: '/give', params: { employee: e.id } })} />}
      {(hrLike || salaryRole) && (
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
          {hrLike && <View style={{ flex: 1 }}><Button label="Edit details" kind="plain" onPress={() => router.push({ pathname: '/staff/edit', params: { id: e.id } })} /></View>}
          {salaryRole && <View style={{ flex: 1 }}><Button label="Salary" kind="plain" onPress={() => router.push({ pathname: '/staff/salary', params: { id: e.id } })} /></View>}
        </View>
      )}
      {(hrLike || plans) && (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}><Button label="Housing" kind="plain" onPress={() => router.push({ pathname: '/staff/housing', params: { id: e.id } })} /></View>
          <View style={{ flex: 1 }}><Button label="Thank-you" kind="plain" onPress={() => router.push({ pathname: '/staff/thanks', params: { id: e.id } })} /></View>
        </View>
      )}
      {hrLike && (
        <View style={{ flexDirection: 'row', gap: 10, marginBottom: 12 }}>
          <View style={{ flex: 1 }}><Button label="Warning" kind="quiet" onPress={() => router.push({ pathname: '/staff/note', params: { id: e.id, kind: 'warning' } })} /></View>
          <View style={{ flex: 1 }}><Button label="Fine" kind="quiet" onPress={() => router.push({ pathname: '/staff/note', params: { id: e.id, kind: 'fine' } })} /></View>
        </View>
      )}
      <Card>
        <T style={{ fontSize: 20, fontWeight: '600', marginBottom: 4 }}>Duties, this week and next</T>
        {duties.map((d) => (
          <View key={d.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }}>
            <Pressable style={{ flex: 1 }} disabled={!plans} accessibilityRole="button" accessibilityHint="Change, give to someone else or cancel"
              onPress={() => router.push({ pathname: '/duty-edit', params: { id: d.id } })}>
              <T style={{ fontWeight: '600' }}>{`${longDay(d.work_date).replace(/ \d{4}$/, '')}, ${dubaiTime(d.starts_at)} to ${dubaiTime(d.ends_at)}`}</T>
              <T style={{ color: colors.textSecondary }}>{`${d.hotels?.name ?? ''}${d.status === 'draft' ? ' (not sent yet)' : ''}${plans ? ' · Tap to change' : ''}`}</T>
            </Pressable>
            {plans && (
              <Button label={d.status === 'draft' ? 'Remove' : 'Cancel'} kind="quiet" onPress={async () => {
                try { await removeDuty(supabase(), d); load(); } catch (x) { setError(x instanceof Error ? x.message : String(x)); }
              }} />
            )}
          </View>
        ))}
        {duties.length === 0 && <T style={{ color: colors.textSecondary }}>No duties coming up.</T>}
      </Card>
      <Card>
        <T style={{ fontSize: 20, fontWeight: '600', marginBottom: 4 }}>{t.documents}</T>
        {docs.map((d) => {
          const left = daysBetween(today, d.expires_on);
          const warn = left <= 30;
          return (
            <View key={d.id}>
              <Row label={DOC_LABELS[d.doc_type]} value={(warn ? '⚠ ' : '') + formatDate(d.expires_on)} warn={warn} />
              {d.file_path ? (
                <Button label={`See ${DOC_LABELS[d.doc_type].toLowerCase()} scan`} kind="quiet"
                  onPress={async () => Linking.openURL(await documentLink(supabase(), d.file_path!))} />
              ) : null}
            </View>
          );
        })}
        {docs.length === 0 && <T style={{ color: colors.textSecondary }}>No documents, or you cannot see them.</T>}
      </Card>
      <Card>
        <Row label={t.phone} value={e.phone} />
        <Row label={t.email} value={e.email ?? '—'} />
        <Row label="Nationality" value={e.nationality ?? '—'} />
      </Card>
    </Screen>
  );
}
