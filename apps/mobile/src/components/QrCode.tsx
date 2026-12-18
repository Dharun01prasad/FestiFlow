import { useMemo } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';
import { create } from 'qrcode';

/** Renders a QR code as SVG paths (no network, no native canvas). */
export function QrCode({ value, size = 220, label }: { value: string; size?: number; label: string }) {
  const { path, n } = useMemo(() => {
    const qr = create(value, { errorCorrectionLevel: 'M' });
    const count = qr.modules.size;
    let d = '';
    for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) if (qr.modules.get(x, y)) d += `M${x + 1} ${y + 1}h1v1h-1z`;
    return { path: d, n: count + 2 };
  }, [value]);
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${n} ${n}`} accessibilityLabel={label} accessible>
      <Rect width={n} height={n} fill="#fff" />
      <Path d={path} fill="#000" />
    </Svg>
  );
}
