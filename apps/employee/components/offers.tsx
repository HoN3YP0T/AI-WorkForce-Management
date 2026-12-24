import { answerCoverOffer, type CoverOffer, type MyDuty } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Message, Sheet, SmallButton, T, fontHead, fontSemi, supabase } from '@workforce/mobile';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '@workforce/tokens';
import { dubaiDate, dubaiTime, dubaiToday, longDay } from '@workforce/validation';
import { useState } from 'react';
import { View } from 'react-native';

const t = strings('en');

/** The office asked about a shift that has started. One tap answers. */
export function AreYouComing({ duty, askedAt, onLate, onCannot }: { duty: MyDuty; askedAt: string; onLate: () => void; onCannot: () => void }) {
  return (
    <View style={{ backgroundColor: colors.warningSoft, borderRadius: 26, padding: 18, marginBottom: 16 }}>
      <T style={{ fontFamily: fontHead, fontSize: 24, letterSpacing: -0.5, color: colors.warning }}>{t.areYouComing}</T>
      <T style={{ fontSize: 15, marginTop: 2 }}>{t.areYouComingNote(dubaiTime(duty.starts_at), dubaiTime(askedAt))}</T>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
        <View style={{ flex: 1 }}><SmallButton label={t.onMyWay} onPress={onLate} /></View>
        <View style={{ flex: 1 }}><SmallButton kind="light" label={t.cantCome} onPress={onCannot} /></View>
      </View>
    </View>
  );
}

const when = (o: CoverOffer) => {
  const started = new Date(o.starts_at).getTime() <= Date.now() + 60_000;
  return `${started ? t.fromNow : dubaiTime(o.starts_at)} – ${dubaiTime(o.ends_at)}`;
};

/** A shift offered to me and a few others. The first to say yes gets it. */
export function OfferedShift({ o, onAnswered }: { o: CoverOffer; onAnswered: (ok: string | null) => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const day = dubaiDate(o.starts_at);
  const answer = async (yes: boolean) => {
    setBusy(yes ? 'yes' : 'no'); setError(null);
    try { await answerCoverOffer(supabase(), o.id, yes); setAsking(false); onAnswered(yes ? t.shiftYours : null); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(null);
  };
  return (
    <View style={{ backgroundColor: colors.main, borderRadius: 26, padding: 18, marginBottom: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name="hand-right" size={18} color="#FFFFFF" />
        <T style={{ fontFamily: fontSemi, fontSize: 15, color: '#FFFFFF', flex: 1 }}>{t.canYouWork}</T>
        <T style={{ fontSize: 14, color: colors.heroText }}>{day === dubaiToday() ? t.today : longDay(day)}</T>
      </View>
      <T style={{ fontFamily: fontHead, fontSize: 32, letterSpacing: -0.9, color: '#FFFFFF', marginTop: 8 }}>{when(o)}</T>
      <T style={{ fontFamily: fontSemi, fontSize: 17, color: '#FFFFFF' }}>{o.hotel}</T>
      <T style={{ fontSize: 15, color: colors.heroText, marginTop: 1 }}>{[o.job, o.address].filter(Boolean).join(', ')}</T>
      <T style={{ fontSize: 14, color: colors.heroText, marginTop: 8 }}>{t.firstYes}</T>
      {error && !asking ? <View style={{ marginTop: 10 }}><Message error={error} /></View> : null}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
        <View style={{ flex: 1 }}><SmallButton kind="dark" label={t.no} busy={busy === 'no'} disabled={!!busy} onPress={() => answer(false)} /></View>
        <View style={{ flex: 2 }}><SmallButton kind="light" icon="checkmark" label={t.iCanCome} disabled={!!busy} onPress={() => { setError(null); setAsking(true); }} /></View>
      </View>
      <Sheet open={asking} onClose={() => { setAsking(false); if (error) onAnswered(null); }} title={t.takeShift} sub={`${o.hotel}, ${when(o)}`}>
        <T style={{ color: colors.textSecondary, marginBottom: 14 }}>{t.takeShiftNote}</T>
        <Message error={error} />
        <SmallButton label={t.yesComing} busy={busy === 'yes'} disabled={!!error} onPress={() => answer(true)} />
      </Sheet>
    </View>
  );
}
