import { Linking } from 'react-native';
import type { FestiEvent } from '@festiflow/contracts';
import { Button, Card, H, P } from './ui';
import { useZoneSharing } from '../lib/useZoneSharing';

export function ZoneCard({ baseUrl, event }: { baseUrl: string; event: FestiEvent | null }) {
  const z = useZoneSharing(baseUrl, event);
  const st = z.status;
  return (
    <Card style={{ marginTop: 16 }}>
      <H>Help the market flow (optional)</H>
      {st.kind === 'unavailable' && <P muted>{st.reason}</P>}
      {st.kind === 'off' && (
        <>
          <P muted>While the app is open, share which market zone you are in. Only the zone name is sent, never your location, and it is forgotten after a minute.</P>
          <Button title="Share my zone" onPress={() => void z.enable()} testID="zone-on" />
        </>
      )}
      {st.kind === 'starting' && <P muted>Starting…</P>}
      {st.kind === 'denied' && (
        <>
          <P>Location permission is off, so nothing is shared. The queue works without it.</P>
          <Button title="Open Settings" onPress={() => void Linking.openSettings()} />
          <Button title="Stop asking" onPress={() => void z.disable()} />
        </>
      )}
      {st.kind === 'sharing' && (
        <>
          <P testID="zone-status">{st.zoneName ? `Sharing zone: ${st.zoneName}` : st.note ?? 'Waiting for a reading…'}</P>
          <P muted>Paused automatically when the app is in the background.</P>
          <Button title="Stop sharing and delete" kind="danger" onPress={() => void z.disable()} testID="zone-off" />
        </>
      )}
    </Card>
  );
}
