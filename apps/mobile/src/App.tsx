import { useEffect, useState } from 'react';
import { SafeAreaView, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import type { FestiEvent } from '@festiflow/contracts';
import { ConnectScreen } from './screens/ConnectScreen';
import type { ConnectTarget } from './screens/ConnectScreen';
import { PassScreen } from './screens/PassScreen';
import { P } from './components/ui';
import { clientFor, describe, ensureGuestSession, unwrap } from './lib/api';
import { connectAndJoin, resumePendingJoin } from './lib/join';
import { forgetMarket } from './lib/forget';
import { dropLegacyConsent, getConnection } from './lib/storage';
import { colors } from './lib/theme';

type Phase =
  | { kind: 'booting' }
  | { kind: 'connect'; error: string | null; busy: boolean }
  | { kind: 'pass'; baseUrl: string; eventId: string; event: FestiEvent | null };

export default function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'booting' });

  // Recover a stored connection and session: the active pass comes back from /me/pass.
  useEffect(() => {
    (async () => {
      await dropLegacyConsent(); // pre-1.0.1 global opt-in is never carried over
      const conn = await getConnection();
      if (!conn) { setPhase({ kind: 'connect', error: null, busy: false }); return; }
      setPhase({ kind: 'pass', baseUrl: conn.baseUrl, eventId: conn.eventId, event: null });
      try {
        const sessionId = await ensureGuestSession(conn.baseUrl, conn.eventId);
        await resumePendingJoin(conn.baseUrl, conn.eventId, sessionId);
        const { event } = await unwrap(clientFor(conn.baseUrl).event(conn.eventId));
        setPhase({ kind: 'pass', baseUrl: conn.baseUrl, eventId: conn.eventId, event });
      } catch {
        // Offline at launch: keep the pass screen; it shows the connection error and retries.
      }
    })();
  }, []);

  async function connect(t: ConnectTarget) {
    setPhase({ kind: 'connect', error: null, busy: true });
    try {
      const event = await connectAndJoin(t);
      setPhase({ kind: 'pass', baseUrl: t.baseUrl, eventId: t.eventId, event });
    } catch (e) {
      setPhase({ kind: 'connect', error: describe(e), busy: false });
    }
  }

  async function forget(baseUrl: string, eventId: string) {
    await forgetMarket(baseUrl, eventId);
    setPhase({ kind: 'connect', error: null, busy: false });
  }

  return (
    <SafeAreaView style={s.root}>
      <StatusBar style="dark" />
      <View style={s.root}>
        {phase.kind === 'booting' && <P>Starting…</P>}
        {phase.kind === 'connect' && <ConnectScreen onConnect={(t) => void connect(t)} busy={phase.busy} error={phase.error} />}
        {phase.kind === 'pass' && (
          <PassScreen
            key={`${phase.baseUrl}|${phase.eventId}`}
            baseUrl={phase.baseUrl}
            event={phase.event}
            onJoinAgain={() => setPhase({ kind: 'connect', error: null, busy: false })}
            onForget={() => void forget(phase.baseUrl, phase.eventId)}
          />
        )}
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({ root: { flex: 1, backgroundColor: colors.bg } });
