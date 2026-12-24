import { hotelMonthCsv, hotelMonthReport, listHotels, type Hotel, type HotelMonthRow } from '@workforce/api';
import { Button, Hero, ListCard, Loading, Message, Screen, T, Title, fontHead, fontSemi, supabase } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { dubaiToday } from '@workforce/validation';
import * as IntentLauncher from 'expo-intent-launcher';
import * as FileSystem from 'expo-file-system/legacy';
import { useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, Share, View } from 'react-native';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const shiftMonth = (m: string, by: number) => {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y!, mo! - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
};
const h = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;

/** Hotel month report: who worked there, how many hours, overtime, late and missed. For the hotel's invoice. */
export default function HotelReport() {
  const [hotels, setHotels] = useState<Hotel[] | null>(null);
  const [hotelId, setHotelId] = useState<string | null>(null);
  const [month, setMonth] = useState(`${dubaiToday().slice(0, 7)}-01`);
  const [rows, setRows] = useState<HotelMonthRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    listHotels(supabase(), { activeOnly: true }).then((x) => { setHotels(x); setHotelId(x[0]?.id ?? null); }).catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!hotelId) return;
    setRows(null);
    hotelMonthReport(supabase(), hotelId, month).then(setRows).catch((e) => { setRows([]); setError(e.message); });
  }, [hotelId, month]);

  if (!hotels) return error ? <Screen><Message error={error} /></Screen> : <Loading />;
  const hotel = hotels.find((x) => x.id === hotelId);
  const monthName = `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
  const tot = (rows ?? []).reduce((a, r) => ({ d: a.d + r.days_worked, m: a.m + r.worked_minutes, o: a.o + r.overtime_minutes, l: a.l + r.late_count, x: a.x + r.missed }), { d: 0, m: 0, o: 0, l: 0, x: 0 });

  const share = async () => {
    if (!rows || !hotel) return;
    setBusy(true);
    setError(null);
    const csv = hotelMonthCsv(rows, hotel.name, monthName);
    try {
      if (Platform.OS !== 'android' || !FileSystem.cacheDirectory) throw new Error('no files');
      const file = `${FileSystem.cacheDirectory}${hotel.short_name.replace(/\W+/g, '-')}-${month.slice(0, 7)}.csv`;
      await FileSystem.writeAsStringAsync(file, '\uFEFF' + csv);
      const uri = await FileSystem.getContentUriAsync(file);
      await IntentLauncher.startActivityAsync('android.intent.action.VIEW', { data: uri, type: 'text/csv', flags: 1 });
    } catch {
      // No app to open it: share the rows as text instead.
      await Share.share({ title: `${hotel.name} ${monthName}`, message: csv }).catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Title sub="For the hotel's invoice">Hotel month report</Title>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginBottom: 12 }}>
        {hotels.map((x) => (
          <Pressable key={x.id} accessibilityRole="button" accessibilityState={{ selected: x.id === hotelId }} onPress={() => setHotelId(x.id)}
            style={{ minHeight: 44, paddingHorizontal: 14, borderRadius: 14, justifyContent: 'center', borderWidth: 1,
              borderColor: x.id === hotelId ? colors.main : colors.line, backgroundColor: x.id === hotelId ? colors.main : colors.card }}>
            <T style={{ fontFamily: fontSemi, color: x.id === hotelId ? '#fff' : colors.text }}>{x.short_name}</T>
          </Pressable>
        ))}
      </ScrollView>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Month before" onPress={() => setMonth(shiftMonth(month, -1))} style={arrow}>
          <Ionicons name="chevron-back" size={20} color={colors.text} />
        </Pressable>
        <T style={{ fontFamily: fontSemi, fontSize: 17 }}>{monthName}</T>
        <Pressable accessibilityRole="button" accessibilityLabel="Next month" onPress={() => setMonth(shiftMonth(month, 1))} style={arrow}>
          <Ionicons name="chevron-forward" size={20} color={colors.text} />
        </Pressable>
      </View>
      <Hero>
        <T style={{ color: colors.heroText }}>{hotel?.name}</T>
        <T style={{ color: colors.highlight, fontFamily: fontHead, fontSize: 36, marginVertical: 4 }}>{`${h(tot.m)} h`}</T>
        <T style={{ color: '#fff' }}>{`${tot.d} days worked · ${h(tot.o)} h overtime · ${tot.l} late · ${tot.x} missed`}</T>
      </Hero>
      {!rows ? <Loading /> : (
        <ListCard>
          {rows.map((r, i) => (
            <View key={r.employee_id} style={{ paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <T style={{ fontFamily: fontSemi, flex: 1 }}>{r.full_name}</T>
                <T style={{ fontFamily: fontSemi, color: colors.main }}>{`${h(r.worked_minutes)} h`}</T>
              </View>
              <T style={{ color: r.missed || r.late_count ? colors.warning : colors.textSecondary, fontSize: 13 }}>
                {`${r.job_role} · ${r.days_worked} of ${r.duties} days${r.overtime_minutes ? ` · ${h(r.overtime_minutes)} h overtime` : ''}${r.late_count ? ` · late ${r.late_count}×` : ''}${r.missed ? ` · missed ${r.missed}` : ''}`}
              </T>
            </View>
          ))}
          {rows.length === 0 && <T style={{ color: colors.textSecondary, paddingVertical: 14 }}>No duties at this hotel in this month.</T>}
        </ListCard>
      )}
      <Message error={error} />
      <Button label="Open as Excel file" kind="highlight" busy={busy} disabled={!rows?.length} onPress={share} />
      <T style={{ color: colors.textSecondary, fontSize: 13, marginTop: 8 }}>For a PDF, open the same report on the website and press Print.</T>
    </Screen>
  );
}

const arrow = { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.card, alignItems: 'center' as const, justifyContent: 'center' as const };
