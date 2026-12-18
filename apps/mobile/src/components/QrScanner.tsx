import { useRef } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Button, H, P } from './ui';
import { colors, space } from '../lib/theme';

/** Camera QR scanner with explicit permission, denied and fallback states. */
export function QrScanner({ onScanned, onCancel }: { onScanned: (data: string) => void; onCancel: () => void }) {
  const [perm, request] = useCameraPermissions();
  const done = useRef(false);

  if (!perm) return <View style={s.center}><P>Checking camera permission…</P></View>;
  if (!perm.granted) {
    return (
      <View style={s.center} accessibilityLiveRegion="polite">
        <H>Camera needed to scan</H>
        <P>{perm.canAskAgain ? 'FestiFlow uses the camera only to read the stall QR code. Nothing is recorded.' : 'Camera access is turned off for FestiFlow. You can allow it in Settings, or paste the join link instead.'}</P>
        {perm.canAskAgain ? <Button title="Allow camera" kind="primary" onPress={() => void request()} /> : <Button title="Open Settings" onPress={() => void Linking.openSettings()} />}
        <Button title="Paste link instead" onPress={onCancel} />
      </View>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <CameraView
        style={{ flex: 1 }}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={(r) => {
          if (done.current) return;
          done.current = true;
          onScanned(r.data);
        }}
        accessibilityLabel="Camera viewfinder. Point at the stall QR code."
      />
      <View style={s.bar}>
        <Text style={{ color: '#fff', fontSize: 16, marginBottom: space(1) }}>Point the camera at the stall QR code.</Text>
        <Button title="Cancel" onPress={onCancel} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', padding: space(3), backgroundColor: colors.bg },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: space(2), paddingBottom: space(4), backgroundColor: 'rgba(0,0,0,0.6)' },
});
