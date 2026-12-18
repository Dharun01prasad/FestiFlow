/**
 * Join a stall queue by scanning its QR code or pasting the join link.
 * The API base URL is the origin of the join link (the web host proxies /api).
 * An optional "API address" override covers emulators (http://10.0.2.2:5173).
 */
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { checkEndpoint, parseJoinLink } from '@festiflow/client';
import type { JoinLink } from '@festiflow/client';
import { Button, Card, H, P } from '../components/ui';
import { QrScanner } from '../components/QrScanner';
import { colors, space } from '../lib/theme';

export interface ConnectTarget { baseUrl: string; eventId: string; stallId: string | null }

export function resolveTarget(link: JoinLink, override: string): { ok: true; target: ConnectTarget } | { ok: false; reason: string } {
  const endpoint = checkEndpoint(override.trim() || link.baseUrl);
  if (!endpoint.ok) return { ok: false, reason: endpoint.reason };
  return { ok: true, target: { baseUrl: endpoint.baseUrl, eventId: link.eventId, stallId: link.stallId } };
}

export function ConnectScreen({ onConnect, busy, error }: { onConnect: (t: ConnectTarget) => void; busy: boolean; error: string | null }) {
  const [scanning, setScanning] = useState(false);
  const [link, setLink] = useState('');
  const [override, setOverride] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  function submit(raw: string) {
    const parsed = parseJoinLink(raw);
    if (!parsed) { setProblem('That is not a FestiFlow join link. It should look like http://192.168.1.20:5173/join/<event>?stall=<stall>.'); return; }
    const r = resolveTarget(parsed, override);
    if (!r.ok) { setProblem(r.reason); return; }
    setProblem(null);
    onConnect(r.target);
  }

  if (scanning) {
    return <QrScanner onScanned={(data) => { setScanning(false); submit(data); }} onCancel={() => setScanning(false)} />;
  }
  const shown = problem ?? error;
  return (
    <ScrollView contentContainerStyle={s.wrap} keyboardShouldPersistTaps="handled">
      <H>Join a queue</H>
      <P muted>Scan the QR code at a stall. You get a numbered ticket and can walk around until it is your turn.</P>
      <Button title="Scan stall QR code" kind="primary" onPress={() => setScanning(true)} disabled={busy} testID="scan" />
      <Card style={{ marginTop: space(2) }}>
        <Text style={s.label} nativeID="linkLabel">Or paste the join link</Text>
        <TextInput
          accessibilityLabelledBy="linkLabel"
          accessibilityLabel="Join link"
          style={s.input}
          value={link}
          onChangeText={setLink}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          placeholder="http://192.168.1.20:5173/join/winter-market?stall=cocoa"
          testID="link"
        />
        <Text style={s.label} nativeID="apiLabel">API address (optional)</Text>
        <TextInput
          accessibilityLabelledBy="apiLabel"
          accessibilityLabel="API address override"
          style={s.input}
          value={override}
          onChangeText={setOverride}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          placeholder="Android emulator: http://10.0.2.2:5173"
          testID="override"
        />
        <Button title={busy ? 'Joining…' : 'Join with link'} onPress={() => submit(link)} disabled={busy || !link.trim()} testID="submit-link" />
      </Card>
      {shown && (
        <View accessible accessibilityLiveRegion="assertive" accessibilityRole="alert" style={s.err}>
          <Text style={{ color: colors.urgent, fontSize: 16 }} testID="connect-error">{shown}</Text>
        </View>
      )}
      <P muted>Guest data stays on the venue network. Public tunnel addresses are refused.</P>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { padding: space(2), paddingTop: space(6) },
  label: { fontSize: 15, fontWeight: '600', color: colors.ink, marginTop: space(1) },
  input: { minHeight: 48, borderWidth: 1, borderColor: '#9AA9B8', borderRadius: 8, paddingHorizontal: space(1.5), fontSize: 16, color: colors.ink, marginTop: 4, backgroundColor: '#fff' },
  err: { backgroundColor: colors.urgentBg, padding: space(1.5), borderRadius: 8, marginVertical: space(1) },
});
