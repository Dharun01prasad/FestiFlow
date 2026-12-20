# FestiFlow for Android (APK)

A **Trusted Web Activity (TWA)**: the FestiFlow web app running full-screen in the phone's Chrome, with its own icon. Because it's real Chrome, everything the web app does works the same way: QR scanning with the camera, location, notifications, keep screen on and the service worker. There is no native code. It uses [android-browser-helper](https://github.com/GoogleChrome/android-browser-helper).


Tested on: Vivo Y400 5G, Android 15

- Opens at `https://<host>/passes` (default host: the live CloudFront URL; override with `-PfestiflowHost=…`).
- Event QR links (`/e/FF-…`) and stall QR links (`/join/…`) open in the app.
- "Your turn" notifications show as FestiFlow's own (Android 13+ asks for permission).
- Needs Chrome, or another TWA-capable browser, on the phone. Otherwise it opens in a Custom Tab.

## Build

Requirements: JDK 17 or 21, Android SDK (platform 35, build-tools 35), Gradle 8.11.

```sh
cd apps/android
echo "sdk.dir=/path/to/android/sdk" > local.properties
gradle assembleRelease -PksFile=/path/release.jks -PksPass=… -PkeyAlias=… -PkeyPass=…
# → app/build/outputs/apk/release/app-release.apk
```

The keystore is never committed. Its SHA-256 fingerprint must be listed in `apps/web/public/.well-known/assetlinks.json`, deployed at `https://<host>/.well-known/assetlinks.json`. Get it with `keytool -list -v -keystore release.jks`. With a different key, the app still works, but Chrome shows a small URL bar at the top.

## Install on a phone

Copy `app-release.apk` to the phone (USB, Drive, or a download link), open it, and allow "Install unknown apps" for the app you opened it with. Or use `adb install app-release.apk`. Not published on Google Play.
