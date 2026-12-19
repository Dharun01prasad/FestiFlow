import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';

/**
 * Camera QR scanner (foreground only). Stops the camera on unmount or success.
 * Handles denied/unavailable cameras; callers always offer a typed fallback.
 */
export function Scanner({ onResult, onClose, label = 'Scan a QR code', fallback = 'Type the code instead.' }: { onResult: (text: string) => void; onClose?: () => void; label?: string; fallback?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'starting' | 'scanning' | 'denied' | 'unavailable' | 'insecure'>('starting');

  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let stopped = false;
    (async () => {
      if (!window.isSecureContext) { setState('insecure'); return; }
      if (!navigator.mediaDevices?.getUserMedia) { setState('unavailable'); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      } catch (e) {
        setState((e as DOMException)?.name === 'NotAllowedError' ? 'denied' : 'unavailable');
        return;
      }
      if (stopped || !video.current) { stream.getTracks().forEach((t) => t.stop()); return; }
      video.current.srcObject = stream;
      await video.current.play().catch(() => {});
      setState('scanning');
      const tick = () => {
        const v = video.current, c = canvas.current;
        if (!v || !c || stopped) return;
        if (v.readyState === v.HAVE_ENOUGH_DATA) {
          c.width = v.videoWidth; c.height = v.videoHeight;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(v, 0, 0, c.width, c.height);
            const img = ctx.getImageData(0, 0, c.width, c.height);
            const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
            if (code?.data) { onResult(code.data); return; }
          }
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    })();
    return () => { stopped = true; cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); };
  }, [onResult]);

  return (
    <div className="scanner" role="region" aria-label={label}>
      <div className="scanner-frame">
        <video ref={video} muted playsInline hidden={state !== 'scanning'} aria-label="Camera preview" />
        {state === 'scanning' && <span className="scanner-target" aria-hidden="true" />}
        {state !== 'scanning' && (
          <div className="scanner-msg" role={state === 'starting' ? 'status' : 'alert'}>
            {state === 'starting' && 'Starting the camera…'}
            {state === 'denied' && <>Camera permission was denied. {fallback}</>}
            {state === 'unavailable' && <>No camera is available. {fallback}</>}
            {state === 'insecure' && <>The camera needs a secure (https) page. {fallback}</>}
          </div>
        )}
      </div>
      <canvas ref={canvas} hidden />
      {onClose && <button className="ghost" onClick={onClose}>Close camera</button>}
    </div>
  );
}
