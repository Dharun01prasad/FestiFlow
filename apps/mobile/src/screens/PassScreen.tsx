import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, RefreshControl, ScrollView, StyleSheet, Text, Vibration, View } from 'react-native';
import type { FestiEvent } from '@festiflow/contracts';
import { Button, Card, H, P } from '../components/ui';
import { QrCode } from '../components/QrCode';
import { ZoneCard } from '../components/ZoneCard';
import { clientFor, describe, serverNow, unwrap } from '../lib/api';
import { countdown, groupProof, redemptionPayload, viewPass } from '../lib/passView';
import { clearActiveTicket, clearProof, getActiveTicket, getProof, setActiveTicket } from '../lib/storage';
import { usePassPoll } from '../lib/usePassPoll';
import { colors, space } from '../lib/theme';

export function PassScreen({ baseUrl, event, onJoinAgain, onForget }: { baseUrl: string; event: FestiEvent | null; onJoinAgain: () => void; onForget: () => void }) {
  const poll = usePassPoll(baseUrl);
  const pass = poll.last;
  const [proof, setProof] = useState<string | null>(null);
  const [now, setNow] = useState(serverNow());
  const announced = useRef<string | null>(null);
  const view = pass ? viewPass(pass, event, poll.stale) : null;

  useEffect(() => { const t = setInterval(() => setNow(serverNow()), 1000); return () => clearInterval(t); }, []);
  // Load the proof for the ticket on screen; a slow load for a previous ticket never lands on the next one.
  const currentId = useRef<string | null>(null);
  useEffect(() => {
    const id = pass?.ticket.id ?? null;
    currentId.current = id;
    setProof(null);
    if (!id) return;
    void getProof(id).then((p) => { if (currentId.current === id) setProof(p); });
  }, [pass?.ticket.id]);
  // One-time redemption: once the server says the ticket is resolved, the proof is deleted from the device.
  useEffect(() => {
    if (pass && view?.terminal) { void clearProof(pass.ticket.id); setProof(null); }
  }, [pass?.ticket.id, view?.terminal]);
  // Reconcile with the persisted active ticket after every successful poll. The server returns no
  // pass once a ticket is redeemed, expired or cancelled, including while the app was closed, so a
  // confirmed absence or a different ticket deletes the old proof. Failed polls change nothing.
  const [ended, setEnded] = useState<string | null>(null);
  useEffect(() => {
    if (poll.lastOkAt === null) return;
    let live = true;
    void (async () => {
      const prev = await getActiveTicket();
      if (!live) return;
      if (prev && prev.baseUrl === baseUrl && pass?.ticket.id !== prev.ticketId) {
        await clearProof(prev.ticketId);
        await clearActiveTicket();
        if (!pass) {
          setEnded(prev.number);
          AccessibilityInfo.announceForAccessibility(`Ticket ${prev.number} is no longer active.`);
        }
      }
      if (pass) {
        setEnded(null);
        if (prev?.ticketId !== pass.ticket.id) {
          await setActiveTicket({ baseUrl, eventId: pass.ticket.eventId, ticketId: pass.ticket.id, number: pass.ticket.number });
        }
      }
    })();
    return () => { live = false; };
  }, [pass?.ticket.id, poll.lastOkAt, baseUrl]);
  useEffect(() => {
    if (!view?.announce || announced.current === view.announce) return;
    announced.current = view.announce;
    AccessibilityInfo.announceForAccessibility(view.announce);
    if (pass?.ticket.status === 'called') Vibration.vibrate([0, 400, 200, 400]);
  }, [view?.announce]);

  function leave() {
    if (!pass) return;
    Alert.alert('Leave the queue?', `Ticket ${pass.ticket.number} will be cancelled.`, [
      { text: 'Keep my place', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => { void unwrap(clientFor(baseUrl).cancel(pass.ticket.id)).then(() => poll.refresh()).catch((e) => Alert.alert('Could not leave', describe(e))); } },
    ]);
  }

  if (!pass) {
    return (
      <ScrollView contentContainerStyle={s.wrap} refreshControl={<RefreshControl refreshing={false} onRefresh={() => void poll.refresh()} />}>
        {poll.lastOkAt === null && poll.error ? (
          <Card tone="alert"><H>Cannot load your ticket</H><P>{describe(poll.error)}</P><Button title="Try again" onPress={() => void poll.refresh()} /></Card>
        ) : poll.lastOkAt === null ? (
          <P>Loading your ticket…</P>
        ) : (
          <Card tone={ended ? 'neutral' : undefined}>
            <H>{ended ? `Ticket ${ended} is no longer active` : 'No active ticket'}</H>
            <P testID="no-ticket">{ended ? 'It was used, expired or cancelled, and its one-time code has been deleted from this phone.' : 'Scan a stall QR code to join a queue.'}</P>
            <Button title="Join a queue" kind="primary" onPress={onJoinAgain} />
          </Card>
        )}
        <Button title="Forget this market" kind="danger" onPress={onForget} />
      </ScrollView>
    );
  }
  const t = pass.ticket;
  const stall = event?.stalls.find((x) => x.id === t.stallId)?.name ?? t.stallId;
  const left = t.status === 'called' ? countdown(t.expiresAt, now) : null;
  return (
    <ScrollView contentContainerStyle={s.wrap} refreshControl={<RefreshControl refreshing={false} onRefresh={() => void poll.refresh()} />}>
      <Text style={s.eyebrow}>{event?.name ?? 'FestiFlow'} · {stall}</Text>
      <Text style={s.number} accessibilityLabel={`Ticket ${t.number.split('').join(' ')}`} testID="ticket-number">{t.number}</Text>
      <Card tone={view!.tone}>
        <View accessibilityLiveRegion="polite">
          <Text style={s.headline} testID="headline">{view!.headline}</Text>
          <P>{view!.detail}</P>
          {left && <Text style={s.countdown} accessibilityLabel={`Time left to collect: ${left}`}>{left} left</Text>}
        </View>
      </Card>
      {view!.showRedemption && (
        <Card style={{ alignItems: 'center' }}>
          {proof ? (
            <>
              <QrCode value={redemptionPayload(t.id, proof)} label={`Redemption code for ticket ${t.number}`} />
              <Text style={s.code} selectable testID="proof">{groupProof(proof)}</Text>
              <P muted>Works once. The vendor scans it or types the code.</P>
            </>
          ) : (
            <P testID="no-proof">The one-time code is on the phone that joined. Tell the vendor your ticket number {t.number}.</P>
          )}
        </Card>
      )}
      {poll.stale && poll.lastOkAt && <P muted>Last updated {new Date(poll.lastOkAt).toLocaleTimeString()}.</P>}
      {view!.terminal ? (
        <Button title="Join another queue" kind="primary" onPress={onJoinAgain} />
      ) : (
        <Button title="Leave queue" kind="danger" onPress={leave} />
      )}
      <ZoneCard baseUrl={baseUrl} event={event} />
      <Button title="Forget this market" onPress={onForget} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { padding: space(2), paddingTop: space(6), paddingBottom: space(6) },
  eyebrow: { fontSize: 15, color: colors.muted, fontWeight: '600' },
  number: { fontSize: 64, fontWeight: '800', color: colors.navy, letterSpacing: 2, marginVertical: space(1) },
  headline: { fontSize: 20, fontWeight: '700', color: colors.ink, marginBottom: 4 },
  countdown: { fontSize: 28, fontWeight: '800', color: colors.urgent, marginTop: space(1), fontVariant: ['tabular-nums'] },
  code: { fontSize: 24, fontWeight: '700', letterSpacing: 2, marginTop: space(1.5), fontFamily: 'monospace', color: colors.ink },
});
