import { documentsPage, staffIds, staffPage, type Employee } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Card, Message, Screen, T, Title, fontSemi, supabase, useAuth } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';

const t = strings('en');

/** People: find a staff member fast, or pick many to change or message at once. */
export default function People() {
  const { profile } = useAuth();
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<Employee[]>([]);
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
      staffPage(supabase(), { search }, pages - 1, 50).then((d) => {
        if (stale) return;
        setTotal(d.total);
        setRows((old) => (pages === 1 ? d.rows : [...old, ...d.rows]));
      }).catch((e) => { if (!stale) setError(e.message); });
    }, 250);
    return () => { stale = true; clearTimeout(h); };
  }, [search, pages]);

  useEffect(() => {
    if (seesDocs) documentsPage(supabase(), { days: 30 }, 0, 1).then((d) => setExpiring(d.total)).catch(() => setExpiring(null));
  }, [seesDocs]);

  const toggle = (id: string) => setPicked((x) => { const n = new Set(x); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allPicked = total > 0 && picked.size === total;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Screen>
        <Title sub={t.appAdmin}>{t.people}</Title>
        {seesDocs && expiring !== null && !selecting && (
          <Card dark>
            <T style={{ color: '#FFFFFF' }}>Documents expire in the next 30 days</T>
            <T style={{ color: colors.highlight, fontSize: 40, fontWeight: '700', fontFamily: 'Sora' }}>{String(expiring)}</T>
          </Card>
        )}
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 16 }}>
          <TextInput
            value={search}
            onChangeText={(x) => { setSearch(x); setPages(1); setPicked(new Set()); }}
            placeholder={t.search}
            accessibilityLabel={t.search}
            placeholderTextColor={colors.textSecondary}
            style={{ flex: 1, minHeight: 52, backgroundColor: '#fff', borderRadius: 16, paddingHorizontal: 16, fontSize: 17 }}
          />
          {canBulk && (
            <Pressable accessibilityRole="button" onPress={() => { setSelecting((x) => !x); setPicked(new Set()); }}
              style={{ minHeight: 52, paddingHorizontal: 16, borderRadius: 16, justifyContent: 'center', backgroundColor: selecting ? colors.main : colors.card }}>
              <T style={{ fontFamily: fontSemi, color: selecting ? '#fff' : colors.main }}>{selecting ? 'Done' : 'Select'}</T>
            </Pressable>
          )}
        </View>
        {!selecting && profile && ['owner', 'hr'].includes(profile.role) && (
          <Button label="Add staff" kind="highlight" onPress={() => router.push('/staff/new')} />
        )}
        {selecting && (
          <Pressable accessibilityRole="button" onPress={() => {
            if (allPicked) return setPicked(new Set());
            staffIds(supabase(), { search }).then((ids) => setPicked(new Set(ids))).catch((e) => setError(e.message));
          }} style={{ paddingVertical: 8, marginBottom: 6 }}>
            <T style={{ fontFamily: fontSemi, color: colors.main }}>{allPicked ? 'Clear all' : `Select all ${total}`}</T>
          </Pressable>
        )}
        <Message error={error} />
        <Card style={{ paddingVertical: 4 }}>
          {rows.map((e, i) => {
            const on = picked.has(e.id);
            return (
              <Pressable
                key={e.id}
                accessibilityRole={selecting ? 'checkbox' : 'button'}
                accessibilityState={selecting ? { checked: on } : undefined}
                onPress={() => (selecting ? toggle(e.id) : router.push(`/staff/${e.id}`))}
                onLongPress={() => { if (canBulk) { setSelecting(true); toggle(e.id); } }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, borderBottomWidth: i === rows.length - 1 ? 0 : 1, borderBottomColor: colors.line, minHeight: 48 }}
              >
                {selecting && (
                  <View style={{ width: 26, height: 26, borderRadius: 8, borderWidth: 2, alignItems: 'center', justifyContent: 'center',
                    borderColor: on ? colors.main : colors.disabled, backgroundColor: on ? colors.main : 'transparent' }}>
                    {on ? <Ionicons name="checkmark" size={16} color={colors.highlight} /> : null}
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <T style={{ fontWeight: '600', fontSize: 17 }}>{e.full_name}</T>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <T style={{ color: colors.textSecondary }}>{e.job_roles?.name}</T>
                    <T style={{ color: colors.textSecondary }}>ID {e.staff_no}</T>
                  </View>
                </View>
              </Pressable>
            );
          })}
          {rows.length === 0 && <T style={{ color: colors.textSecondary, paddingVertical: 14 }}>No staff found.</T>}
        </Card>
        {selecting && <View style={{ height: 90 }} />}
      </Screen>
      {selecting && picked.size > 0 && (
        <View style={{ position: 'absolute', left: 16, right: 16, bottom: 96, flexDirection: 'row', alignItems: 'center', gap: 12,
          backgroundColor: colors.main, borderRadius: 20, padding: 12, paddingLeft: 18 }}>
          <T style={{ color: '#fff', fontFamily: fontSemi, flex: 1 }}>{`${picked.size} picked`}</T>
          <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/people-bulk', params: { ids: [...picked].join(',') } })}
            style={{ backgroundColor: colors.highlight, borderRadius: 14, minHeight: 46, paddingHorizontal: 18, justifyContent: 'center' }}>
            <T style={{ fontFamily: fontSemi, color: colors.main }}>Change or message</T>
          </Pressable>
        </View>
      )}
    </View>
  );
}
