import type { RequestStatus } from '@workforce/api';
import { strings } from '@workforce/i18n';
import { T } from '@workforce/mobile';
import { colors } from '@workforce/tokens';
import { View } from 'react-native';

const t = strings('en');

/** Status in words with a sign, never colour alone. */
export function StatusTag({ status }: { status: RequestStatus }) {
  const map = {
    pending: { label: '⏳ ' + t.waiting, bg: colors.quiet, fg: colors.text },
    approved: { label: '✓ ' + t.approved, bg: colors.highlight, fg: colors.text },
    declined: { label: '✕ ' + t.declined, bg: colors.warningSoft, fg: colors.warning },
    cancelled: { label: t.cancelled, bg: colors.background, fg: colors.textSecondary },
  }[status];
  return (
    <View style={{ backgroundColor: map.bg, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4, alignSelf: 'flex-start' }}>
      <T style={{ color: map.fg, fontWeight: '600', fontSize: 15 }}>{map.label}</T>
    </View>
  );
}
