import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export function QrImage({ text, label, size = 220 }: { text: string; label: string; size?: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(text, { margin: 1, width: size, errorCorrectionLevel: 'M' }).then((u) => live && setSrc(u), () => live && setSrc(null));
    return () => { live = false; };
  }, [text, size]);
  return src ? <img className="qr" src={src} width={size} height={size} alt={label} /> : <div className="qr qr-loading" style={{ width: size, height: size }} aria-label={`${label} loading`} />;
}
