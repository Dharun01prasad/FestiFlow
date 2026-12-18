import { useEffect, useState } from 'react';
import { SafeAreaView, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import type { FestiEvent } from '@festiflow/contracts';
import { ConnectScreen } from './screens/ConnectScreen';
import type { ConnectTarget } from './screens/ConnectScreen';
import { PassScreen } from './screens/PassScreen';
import { P } from './components/ui';
import { clientFor, describe, ensureGuestSession, unwrap } from './lib/api';
import { connectAndJoin } from './lib/join';
import { clearConnection, clearToken, getConnection } from './lib/storage';
import { colors } from './lib/theme';

type Phase =
  | { kind: 'booting' }
  | { kind: 'connect'; error: string | null; busy: boolean }
  | { kind: 'pass'; baseUrl: string; event: FestiEvent | null };

export default function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'booting' });

  // Recover a stored connection and session: the active pass comes back from /me/pass.
  useEffect(() => {
    (async () => {
      const conn = await getConnection();
      if (!conn) { setPhase({ kind: 'connect', error: null, busy: false }); return; }
      setPhase({ kind: 'pass', baseUrl: conn.baseUrl, event: null });
      try {
        await ensureGuestSession(conn.baseUrl, conn.eventId);
        const { event } = await unwrap(clientFor(conn.baseUrl).event(conn.eventId));
        setPhase({ kind: 'pass', baseUrl: conn.baseUrl, event });
      } catch {
        // Offline at launch: keep the pass screen; it shows the connection error and retries.
      }
    })();
  }, []);

  async function connect(t: ConnectTarget) {
    setPhase({ kind: 'connect', error: null, busy: true });
    try {
      const event = await connectAndJoin(t);
      setPhase({ kind: 'pass', baseUrl: t.baseUrl, event });
    } catch (e) {
      setPhase({ kind: 'connect', error: describe(e), busy: false });
    }
  }

  async function forget(baseUrl: string) {
    await clearToken(baseUrl);
    await clearConnection();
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
            key={phase.baseUrl}
            baseUrl={phase.baseUrl}
            event={phase.event}
            onJoinAgain={() => setPhase({ kind: 'connect', error: null, busy: false })}
            onForget={() => void forget(phase.baseUrl)}
          />
        )}
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({ root: { flex: 1, backgroundColor: colors.bg } });
