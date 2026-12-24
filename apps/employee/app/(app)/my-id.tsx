import { idCheckUrl, idPhotoLink, myCard, myIdCode, type MyCard } from '@workforce/api';
import { Avatar, Button, Loading, Message, QrCode, Screen, T, Title, fontHead, fontSemi, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { WEEKDAY_SHORT, dubaiToday, isoWeekday } from '@workforce/validation';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Image, Modal, Pressable, View } from 'react-native';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SITE = process.env.EXPO_PUBLIC_SITE_URL;
const clock = (d: Date) => d.toLocaleTimeString('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

/** My staff ID: a card with a QR code that changes every 30 seconds, for hotel security. */
export default function MyId() {
  const [card, setCard] = useState<MyCard | null | undefined>(undefined);
  const [photo, setPhoto] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [now, setNow] = useState(new Date());
  const [big, setBig] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const db = supabase();
    myCard(db).then((c) => {
      setCard(c);
      if (c?.photo_path) idPhotoLink(db, c.photo_path).then(setPhoto).catch(() => setPhoto(null));
    }).catch((e) => { setCard(null); setError(e.message); });
  }, []);

  // A fresh code every 25 seconds; the live clock ticks every second.
  useEffect(() => {
    let stop = false;
    const load = () => myIdCode(supabase()).then((c) => { if (!stop) { setCode(c.code); setError(null); } })
      .catch((e) => { if (!stop) setError(e.message); });
    load();
    const refresh = setInterval(load, 25000);
    const tick = setInterval(() => setNow(new Date()), 1000);
    return () => { stop = true; clearInterval(refresh); clearInterval(tick); };
  }, []);

  useEffect(() => {
    let loop: Animated.CompositeAnimation | null = null;
    const start = () => {
      loop = Animated.loop(Animated.sequence([
        Animated.timing(pulse, { toValue: 0.3, duration: 700, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
      ]));
      loop.start();
    };
    AccessibilityInfo.isReduceMotionEnabled().then((r) => { if (!r) start(); });
    return () => loop?.stop();
  }, [pulse]);

  if (card === undefined) return <Loading />;
  const today = dubaiToday();
  const live = `Live · ${clock(now)} · ${WEEKDAY_SHORT[isoWeekday(today) - 1]} ${Number(today.slice(8))} ${MONTHS[Number(today.slice(5, 7)) - 1]}`;
  const url = code && SITE ? idCheckUrl(SITE, code) : null;
  const name = card?.full_name ?? '';

  return (
    <Screen>
      <Title sub="Show this to hotel security">My staff ID</Title>
      <Message error={error ?? (SITE ? null : 'The office has not set the website address for this app yet, so the code cannot be shown.')} />
      {card ? (
        <>
          <View style={{ backgroundColor: colors.main, borderRadius: 22, padding: 16, flexDirection: 'row', gap: 14, alignItems: 'center' }}>
            {photo
              ? <Image source={{ uri: photo }} accessibilityLabel={`Photo of ${name}`} style={{ width: 84, height: 84, borderRadius: 20, borderWidth: 3, borderColor: colors.highlight }} />
              : <Avatar name={name} size={84} />}
            <View style={{ flex: 1 }}>
              <T style={{ color: colors.highlight, fontFamily: fontSemi, fontSize: 11, letterSpacing: 2 }}>STAFF ID</T>
              <T style={{ color: '#FFFFFF', fontFamily: fontHead, fontSize: 19, marginTop: 4 }}>{name}</T>
              <T style={{ color: '#CFE3DE', fontSize: 13, marginTop: 2 }}>{`${card.job_roles?.name ?? ''} · No. ${card.staff_no}`}</T>
            </View>
          </View>
          <View style={{ backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, marginTop: 12, padding: 18, alignItems: 'center', gap: 12 }}>
            <T style={{ color: colors.textSecondary, fontSize: 13 }}>Security scans this</T>
            <Pressable accessibilityRole="button" accessibilityLabel="Show the code full screen" onPress={() => setBig(true)}>
              {url ? <QrCode value={url} size={200} /> : <View style={{ width: 200, height: 200 }} />}
            </Pressable>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.highlight, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 14 }}>
              <Animated.View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.main, opacity: pulse }} />
              <T style={{ fontFamily: fontSemi, fontSize: 13, color: colors.main }}>{live}</T>
            </View>
          </View>
          <T style={{ color: colors.textSecondary, fontSize: 13, marginTop: 12, lineHeight: 19 }}>
            The code changes every 30 seconds, so a screenshot or photo of it does not work. If you have no internet, the code stops changing.
          </T>
          <Button label="Full screen code" kind="plain" onPress={() => setBig(true)} />
        </>
      ) : <T style={{ color: colors.textSecondary }}>Your staff ID is not ready. Message the office.</T>}
      <Button label="Back" kind="quiet" onPress={() => router.back()} />
      <Modal visible={big} animationType="fade" onRequestClose={() => setBig(false)}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => setBig(false)}
          style={{ flex: 1, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', gap: 18 }}>
          {url ? <QrCode value={url} size={300} /> : null}
          <T style={{ fontFamily: fontHead, fontSize: 20 }}>{name}</T>
          <T style={{ color: colors.textSecondary }}>{`${live} · Tap to close`}</T>
        </Pressable>
      </Modal>
    </Screen>
  );
}
