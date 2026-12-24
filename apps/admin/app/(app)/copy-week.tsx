import { copyLastWeekAll, listHotels, sendRoster } from '@workforce/api';
import { Button, ListCard, ListRow, Message, Screen, T, Title, fontSemi, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { addDays, dubaiToday, formatDate, weekStart } from '@workforce/validation';
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

type Result = Awaited<ReturnType<typeof copyLastWeekAll>>;

/** Copy last week's duties into a week, for every hotel at once. They come in as drafts. */
export default function CopyWeek() {
  const thisWeek = weekStart(dubaiToday());
  const nextWeek = addDays(thisWeek, 7);
  const [target, setTarget] = useState(nextWeek);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<number | null>(null);
  const label = (w: string) => `${formatDate(w)} to ${formatDate(addDays(w, 6))}`;

  return (
    <Screen>
      <Title sub="Every hotel at once">Copy last week</Title>
      <T style={{ color: colors.textSecondary, marginBottom: 14 }}>
        Each person's duties from the week before are copied as drafts. Anyone who already has a duty that day, or would break a rule, is skipped and listed.
      </T>
      <ListCard>
        {[{ w: thisWeek, name: 'This week' }, { w: nextWeek, name: 'Next week' }].map((x, i) => (
          <ListRow key={x.w} first={i === 0} icon={target === x.w ? 'radio-button-on' : 'radio-button-off'} label={x.name} note={label(x.w)}
            chevron={false} onPress={() => { setTarget(x.w); setResult(null); }} />
        ))}
      </ListCard>
      {!result && <Button label={`Copy into ${target === thisWeek ? 'this' : 'next'} week`} busy={busy} onPress={async () => {
        setBusy(true);
        setError(null);
        try { setResult(await copyLastWeekAll(supabase(), target)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
      }} />}
      <Message error={error} />
      {result && (
        <View style={{ gap: 12 }}>
          <Message ok={`${result.copied} duties copied at ${result.hotels} ${result.hotels === 1 ? 'hotel' : 'hotels'} as drafts.`} />
          {result.skipped.length > 0 && (
            <ListCard>
              <T style={{ fontFamily: fontSemi, color: colors.warning, paddingTop: 12 }}>{`${result.skipped.length} skipped`}</T>
              {result.skipped.slice(0, 40).map((x, i) => (
                <T key={i} style={{ paddingVertical: 6 }}>{`${x.name}, ${x.hotel}, ${x.date ? formatDate(x.date) : ''}: ${x.reason}`}</T>
              ))}
            </ListCard>
          )}
          {sent === null ? (
            <>
              <T style={{ color: colors.textSecondary }}>Staff don't see drafts yet. Check the roster first if you like, then send them.</T>
              <Button label="Send to staff now" busy={busy} disabled={result.copied === 0} onPress={async () => {
                setBusy(true);
                setError(null);
                try {
                  const db = supabase();
                  let n = 0;
                  for (const h of await listHotels(db, { activeOnly: true })) n += await sendRoster(db, h.id, target);
                  setSent(n);
                } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
              }} />
            </>
          ) : <Message ok={`${sent} duties sent. Staff see them in MyWorkforce now.`} />}
          <Button label="See the roster" kind="plain" onPress={() => router.replace('/roster')} />
        </View>
      )}
    </Screen>
  );
}
