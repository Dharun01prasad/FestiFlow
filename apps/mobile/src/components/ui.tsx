import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { colors, space } from '../lib/theme';

export function Card({ children, style, tone }: { children: ReactNode; style?: StyleProp<ViewStyle>; tone?: 'calm' | 'alert' | 'urgent' | 'neutral' }) {
  const toneStyle = tone === 'calm' ? s.calm : tone === 'alert' ? s.alert : tone === 'urgent' ? s.urgent : tone === 'neutral' ? s.neutral : null;
  return <View style={[s.card, toneStyle, style]}>{children}</View>;
}

export function Button({ title, onPress, kind = 'default', disabled, testID }: { title: string; onPress: () => void; kind?: 'primary' | 'default' | 'danger'; disabled?: boolean; testID?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [s.btn, kind === 'primary' && s.primary, kind === 'danger' && s.danger, (pressed || disabled) && { opacity: 0.6 }]}
    >
      <Text style={[s.btnText, kind === 'primary' && { color: '#fff' }, kind === 'danger' && { color: colors.urgent }]}>{title}</Text>
    </Pressable>
  );
}

export const H = ({ children }: { children: ReactNode }) => <Text accessibilityRole="header" style={s.h}>{children}</Text>;
export const P = ({ children, muted, testID }: { children: ReactNode; muted?: boolean; testID?: string }) => <Text testID={testID} style={[s.p, muted && { color: colors.muted, fontSize: 14 }]}>{children}</Text>;

const s = StyleSheet.create({
  card: { backgroundColor: colors.card, borderColor: colors.line, borderWidth: 1, borderRadius: 12, padding: space(2), marginBottom: space(1.5) },
  calm: { backgroundColor: colors.calmBg, borderLeftColor: colors.calm, borderLeftWidth: 6 },
  alert: { backgroundColor: colors.alertBg, borderLeftColor: colors.alert, borderLeftWidth: 6 },
  urgent: { backgroundColor: colors.urgentBg, borderLeftColor: colors.urgent, borderLeftWidth: 6 },
  neutral: { borderLeftColor: '#8090A0', borderLeftWidth: 6 },
  btn: { minHeight: 48, borderRadius: 8, borderWidth: 1, borderColor: '#9AA9B8', backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', paddingHorizontal: space(2), marginTop: space(1) },
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  danger: { borderColor: '#E0A6A2' },
  btnText: { fontSize: 17, fontWeight: '600', color: colors.ink },
  h: { fontSize: 22, fontWeight: '700', color: colors.ink, marginBottom: space(1) },
  p: { fontSize: 16, color: colors.ink, lineHeight: 22, marginVertical: 2 },
});
