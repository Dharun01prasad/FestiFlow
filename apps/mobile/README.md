# apps/mobile: Expo React Native guest app (MVP2)

**Owner: lead.** This app's dependencies are **isolated** from the root npm workspaces. It has its own `package.json` and lockfile, so Expo's toolchain never affects library or web installs.

Planned pins for MVP2, confirmed when the app is created:

| Tool | Version |
|---|---|
| Expo SDK | 58 (`expo@58.1.4`) |
| Node | same as root, `.nvmrc` |
| Target | Android first (emulator host `10.0.2.2`, or a private LAN IP on a trusted network) |

Scope: QR scanner with a manual join-link fallback, configurable API base URL, a securely persisted guest session, active pass recovery, opt-in foreground zone updates with withdrawal, accessible status changes and a one-time redemption display. Vendor and organiser surfaces stay on web.

Status: **not started** (foundation only).
