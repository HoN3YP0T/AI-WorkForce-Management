import { helpContacts } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { Button, Card, Screen, T, Title, supabase } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Pressable } from 'react-native';

const t = strings('en');

/** Help: message the office, report privately to the owner, emergency call. */
export default function Help() {
  const [phone, setPhone] = useState('999');
  useEffect(() => { helpContacts(supabase()).then((c) => c.emergency_phone && setPhone(c.emergency_phone)).catch(() => {}); }, []);
  return (
    <Screen>
      <Title>{t.help}</Title>
      <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/chat', params: { kind: 'office' } })}>
        <Card><T style={{ fontSize: 20, fontWeight: '700' }}>{'💬 ' + t.messageOffice}</T></Card>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/chat', params: { kind: 'private_owner' } })}>
        <Card>
          <T style={{ fontSize: 20, fontWeight: '700' }}>{'🔒 ' + t.reportOwner}</T>
          <T style={{ color: colors.textSecondary, marginTop: 4 }}>{t.reportOwnerWhy}</T>
        </Card>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={`${t.emergencyCall} ${phone}`} onPress={() => Linking.openURL(`tel:${phone}`)}>
        <Card style={{ backgroundColor: colors.warning }}>
          <T style={{ fontSize: 22, fontWeight: '700', color: '#fff' }}>{`📞 ${t.emergencyCall}, ${phone}`}</T>
        </Card>
      </Pressable>
      <Button label={t.back} kind="quiet" onPress={() => router.back()} />
    </Screen>
  );
}
