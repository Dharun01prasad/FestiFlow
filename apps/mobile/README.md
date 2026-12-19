# FestiFlow guest app (Expo, Android first)

The native guest app for MVP2. Vendor and organiser surfaces stay on the web app.

It is isolated from the root npm workspaces. It has its own `package-lock.json` and pins Expo SDK 58 (React Native 0.88, React 19.3.0), and it imports `@festiflow/contracts` and `@festiflow/client` straight from `packages/*/src` through Metro and TypeScript paths.

## What it does

| Feature | Where |
|---|---|
| Scan a stall join QR (camera permission, denied, and "open Settings" states) | `src/components/QrScanner.tsx` |
| Manual join-link fallback with an optional API address override (emulator `10.0.2.2`) | `src/screens/ConnectScreen.tsx` |
| Endpoint policy: plain HTTP only to private IPv4, emulator or loopback hosts. Public tunnels (ngrok, trycloudflare, loca.lt, exp.direct and others) are refused even over HTTPS | `packages/client/src/joinLink.ts` |
| Server-bound guest session as a Bearer token in SecureStore. The active pass is recovered from `/me/pass` after a restart | `src/lib/api.ts`, `src/lib/storage.ts`, `src/App.tsx` |
| Pass polling every 5 s in the foreground only. Two failures mark it stale and hide walking advice | `src/lib/usePassPoll.ts` |
| Called countdown, accessible announcements (`announceForAccessibility` plus live regions) and vibration on call | `src/screens/PassScreen.tsx`, `src/lib/passView.ts` |
| Lost-response join recovery: the join request ID is saved before the request, scoped to endpoint, event, session and stall. After a timeout, a rescan or an app restart replays the same ID and gets the original ticket and proof back. It is cleared once the proof is saved or the server rejects the join outright. A replayed receipt for a ticket that is no longer active is discarded | `src/lib/join.ts` |
| One-time redemption QR (`FF1:<ticket>:<proof>`) and grouped code. The proof lives only in SecureStore. The active ticket is remembered across restarts, so its proof is deleted on the first successful poll that shows it redeemed, expired, cancelled or replaced, even if that happened while the app was closed. Failed polls never delete it | `src/components/QrCode.tsx`, `src/screens/PassScreen.tsx` |
| Opt-in coarse zone sharing, consented per endpoint and event (a new market starts off): foreground only, paused in background, opt-out withdraws server data. The phone maps a reading to a zone (`locateZone`) and sends only `{zoneId, observedAt}`. Coordinates never leave the device | `src/lib/useZoneSharing.ts`, `src/components/ZoneCard.tsx` |

**Forget this market** stops sharing and withdraws zone data while the session is still valid, then deletes that market's consent, any pending join, the active proof, the session token and the saved connection (`src/lib/forget.ts`).

Zone sharing needs the venue anchor. Start the API with `FESTIFLOW_VENUE_ANCHOR="lat,lng[,rotationDeg]"`; without it the card says sharing is unavailable and nothing else changes.

## Run against a local FestiFlow

1. At the repo root, start the API and web on your LAN: `WEB_HOST=0.0.0.0 npm run dev`. Vite prints the LAN address, for example `http://192.168.1.20:5173`.
2. In `apps/mobile`, run `npm ci`, then `npx expo start --lan` (Expo Go or a dev build on the same Wi-Fi).
3. Open the web app on a computer **using that LAN address** (the join QR encodes the page origin), show a stall's join QR, and scan it with the phone. The app talks to the same origin, because Vite proxies `/api`.
4. Android emulator: paste the join link and set the API address to `http://10.0.2.2:5173`.

Never expose the API through a public tunnel. The app refuses tunnel hosts.

## Checks

```sh
cd apps/mobile
npm ci
npm run typecheck
npm test                 # jest-expo: pass view logic and the connect screen
npm run export:android   # Hermes bundle in dist/ (ignored by git)
```

## Device and APK status

**Not yet verified on a device.** This machine has no Android SDK or adb, so no APK has been built and no phone has been tested. Verified so far: typecheck, component tests and `expo export --platform android` (Hermes bundle).

With the Android toolchain installed, a local debug APK is built with `npm run build:apk`. That runs `expo prebuild` and then `gradlew assembleDebug`, and the output is `android/app/build/outputs/apk/debug/app-debug.apk`. `android/`, APKs and keystores are git-ignored, and none are committed.

`expo-build-properties` sets `usesCleartextTraffic` so the app can reach a LAN API over HTTP. The app's own endpoint policy refuses plain HTTP to any non-private host.
