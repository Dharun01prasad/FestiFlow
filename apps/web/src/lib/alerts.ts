/**
 * Alerts while a visitor waits: a short chime, vibration, a system notification, keeping the
 * screen awake, and installing FestiFlow on the home screen.
 *
 * A web page can't run once it is closed or the phone is locked, so the advice is to keep the
 * page open (or installed and in front) while waiting. Background alerts need the native app.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}

// ---------------------------------------------------------------- sound

let audio: AudioContext | null = null;
export function unlockSound(): void {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audio ??= new Ctx();
    if (audio.state === 'suspended') void audio.resume();
  } catch { /* no audio */ }
}

/** Two rising tones, about half a second. Silent if the page hasn't been touched yet. */
export function chime(): void {
  if (!audio || audio.state !== 'running') return;
  const t0 = audio.currentTime;
  for (const [i, freq] of [660, 880].entries()) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const start = t0 + i * 0.22;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.35, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.2);
    osc.connect(gain).connect(audio.destination);
    osc.start(start);
    osc.stop(start + 0.22);
  }
}

// ---------------------------------------------------------------- alert

/** Chime, buzz and (if allowed and the page isn't in front) a system notification. */
export async function alertVisitor(text: string): Promise<void> {
  chime();
  try { navigator.vibrate?.([250, 120, 250, 120, 400]); } catch { /* not supported */ }
  if (!('Notification' in window) || Notification.permission !== 'granted' || document.visibilityState === 'visible') return;
  const options = { body: text, tag: 'festiflow-turn', renotify: true, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', vibrate: [250, 120, 250] } as NotificationOptions;
  try {
    // Android only allows notifications through the service worker.
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    if (reg) { await reg.showNotification('FestiFlow', options); return; }
    new Notification('FestiFlow', options);
  } catch { /* not supported */ }
}

// ---------------------------------------------------------------- keep the screen on

type Sentinel = { release(): Promise<void>; addEventListener(t: 'release', f: () => void): void };
const wakeSupported = () => typeof navigator !== 'undefined' && 'wakeLock' in navigator;
const WAKE_KEY = 'ff_keep_awake';

/**
 * Keeps the screen on while `active` (the visitor has a pass) and they've switched it on.
 * The browser drops the lock when the page is hidden; it is taken again when they come back.
 */
export function useKeepAwake(active: boolean) {
  const [wanted, setWanted] = useState(() => { try { return localStorage.getItem(WAKE_KEY) === '1'; } catch { return false; } });
  const [held, setHeld] = useState(false);
  const lock = useRef<Sentinel | null>(null);

  const acquire = useCallback(async () => {
    if (!wakeSupported() || lock.current || document.visibilityState !== 'visible') return;
    try {
      const s = (await (navigator as unknown as { wakeLock: { request(t: 'screen'): Promise<Sentinel> } }).wakeLock.request('screen'));
      lock.current = s;
      setHeld(true);
      s.addEventListener('release', () => { lock.current = null; setHeld(false); });
    } catch { setHeld(false); }
  }, []);
  const release = useCallback(() => { void lock.current?.release().catch(() => {}); lock.current = null; setHeld(false); }, []);

  useEffect(() => {
    if (!(wanted && active)) { release(); return; }
    void acquire();
    const again = () => { if (document.visibilityState === 'visible') void acquire(); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [wanted, active, acquire, release]);
  useEffect(() => release, [release]);

  const toggle = useCallback(() => {
    setWanted((w) => { const next = !w; try { localStorage.setItem(WAKE_KEY, next ? '1' : '0'); } catch { /* private mode */ } return next; });
    unlockSound();
  }, []);
  return { supported: wakeSupported(), wanted, held, toggle };
}

// ---------------------------------------------------------------- install

type InstallEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
let deferred: InstallEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e as InstallEvent; listeners.forEach((f) => f()); });
  window.addEventListener('appinstalled', () => { deferred = null; listeners.forEach((f) => f()); });
}

export const isInstalled = () => typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true);
const isIos = () => typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);

/** "Add to home screen": Chrome/Android gives a one-tap prompt; iPhone gets the Share-menu hint. */
export function useInstall() {
  const [, bump] = useState(0);
  useEffect(() => { const f = () => bump((n) => n + 1); listeners.add(f); return () => { listeners.delete(f); }; }, []);
  const install = useCallback(async () => {
    if (!deferred) return;
    await deferred.prompt();
    await deferred.userChoice.catch(() => null);
    deferred = null;
    bump((n) => n + 1);
  }, []);
  const mode: 'installed' | 'prompt' | 'ios' | 'none' = isInstalled() ? 'installed' : deferred ? 'prompt' : isIos() ? 'ios' : 'none';
  return { mode, install };
}
