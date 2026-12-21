# Vlive

A React Native / Expo app for tracking live channels and controlling home PCs.

## Features

- **Live channels feed** — shows currently live streams from saved YouTube channels via the Holodex and YouTube Data APIs, with pull-to-refresh.
- **Channel management** — save channels as Holodex or YouTube entries in AsyncStorage, view and delete them, and add channels by ID or by search.
- **Channel search** — search YouTube channels by name and add them to your saved list.
- **Live notifications** — opt-in alerts when a saved channel goes live, configured from the **Notifications** drawer screen. Android uses system notifications with periodic background checks (minimum ~15 minutes, scheduled by Android) and foreground checks every 5 minutes while the app is open. Desktop browsers use the browser Notification API and check every 2 minutes while the tab is open; closed-tab web push is not configured because it requires a push server. Enabling notifications waits for a complete live check to mark currently live streams as seen before alerts begin, each new live video is notified once, and tapping a notification opens YouTube.
- **PC Control** — check the online status of a hardcoded list of PCs and send wake requests to a WakePC server. PC names are currently hardcoded in `components/PCControl.tsx` rather than user-configurable in the app.
- **Cross-platform** — runs on Android, iOS, and web through Expo.

## Tech Stack

- Expo SDK 54 (`expo` ~54.0.37) / React Native 0.81.5
- React 19.1 and TypeScript 5.9
- `@react-navigation/drawer` for drawer navigation
- AsyncStorage (`@react-native-async-storage/async-storage`)
- `react-native-dotenv` for build-time environment variables
- Bun as the package manager

## Requirements

- [Bun](https://bun.sh/) (lockfile format: `bun.lockb`)
- Node.js 22+ if a tool expects `node` on `PATH` (CI explicitly sets up Node 22 for bundling and Gradle)
- Android Studio / Android SDK for Android builds, or Xcode for iOS builds

## Environment Setup

Environment variables are read at build time from `.env` via `react-native-dotenv`. Copy the example file and fill in your own values:

```bash
cp .env.example .env
```

Required variables:

| Variable | Description |
|----------|-------------|
| `GG_API_KEY` | Google / YouTube Data API key (channel search, channel info, live status) |
| `HOLODEX_API_KEY` | Holodex API key (live channels endpoint) |
| `WAKEPC_SERVER_URL` | Base URL of the WakePC server, without a trailing slash |

`.env` is gitignored — never commit real credentials. `.env.example` contains placeholders only.

> **Credential exposure warning:** `react-native-dotenv` inlines these values into compiled output, so they are extractable from web bundles and Android/iOS binaries. `WAKEPC_SERVER_URL` can wake PCs if the WakePC server has no authentication. Use restricted, rotatable API keys (not private or broadly privileged keys), consider an authenticating proxy or runtime-provided keys, and do not publish web bundles, APKs, or other artifacts containing private keys.

## Quick Start

Using Bun:

```bash
# Install dependencies from the frozen lockfile
bun install --frozen-lockfile

# Start the Expo development server
bun start

# Run on Android
bun run android

# Run on iOS
bun run ios

# Run in a web browser
bun run web

# Type-check the project
bun run typecheck

# Run unit tests
bun test
```

Do not use `npm` or `yarn` in this repository; `bun.lockb` is the single source of truth for dependencies.

## Scripts

| Script | Command | Description |
|--------|---------|-------------|
| `start` | `expo start` | Start the Expo dev server |
| `android` | `expo run:android` | Build and run the Android app |
| `ios` | `expo run:ios` | Build and run the iOS app |
| `web` | `expo start --web` | Start the web dev server |
| `typecheck` | `tsc --noEmit` | Type-check with TypeScript |
| `test` | `bun test` | Run unit tests |

## Project Structure

```text
.
├── App.tsx                  # Root component and drawer navigation
├── components/
│   ├── drawer/              # Custom drawer navigation
│   ├── channelList.tsx      # Saved channel list management
│   ├── inputs.tsx           # Add-by-ID and flush screens
│   ├── liveChannels.tsx     # Live channels feed
│   ├── notificationSettings.tsx # Live notification preferences screen
│   ├── PCCard.tsx           # Per-PC status/wake card
│   ├── PCControl.tsx        # PC Control screen (hardcoded PC list)
│   └── search.tsx           # Channel search screen
├── utils/
│   ├── fetchChannels.ts     # Holodex and YouTube API calls
│   ├── liveFeed.ts          # Live feed normalization helpers
│   ├── liveNotificationCore.ts    # Seen-video filtering and notification payloads
│   ├── liveNotificationManager.ts # Live notification checks and dedupe storage
│   ├── notificationPreferences.ts # AsyncStorage notification toggle/seen IDs
│   ├── pcApi.ts             # WakePC server API calls
│   ├── pushNotifications.ts # Web Notification API and tab polling
│   ├── pushNotifications.native.ts # Native notifications and background task
│   ├── Redirect.ts          # Open videos in YouTube
│   ├── ResponseHelper.ts    # Add/delete channel helpers
│   ├── storage.ts           # AsyncStorage channel persistence
│   └── __tests__/           # Bun unit tests (live feed, notification core, manager)
├── Types/
│   └── env.d.ts             # `@env` module declarations
├── assets/                  # Icons, splash images, static assets
├── .github/workflows/       # CI and release workflows
├── app.json                 # Expo configuration
├── eas.json                 # EAS build profiles
├── babel.config.js          # Babel config (includes react-native-dotenv)
├── tsconfig.json            # TypeScript config
├── .env.example             # Environment variable template
└── package.json             # Dependencies and scripts
```

## Live Notifications

Open the **Notifications** screen from the drawer to turn alerts on or off, check permission and background-check status, and send a test notification.

Notifications are generated on-device by polling the existing Holodex/YouTube live endpoints and comparing against saved live video IDs in AsyncStorage. No Firebase/Expo push server or extra environment variables are required, and the existing API keys in `.env` are used.

- **Android:** uses `expo-notifications` with a high-importance `live-channels` channel and `expo-background-task` for periodic background checks (`minimumInterval: 15` minutes). Foreground checks run every 5 minutes while active, on app resume, and from Home feed refreshes. Android controls exact background timing, so Doze/battery optimization can delay alerts. Background tasks are not available in Expo Go; use a development or production build (`bun run android` or the release APK). Android 13+ asks for notification permission when enabling alerts.
- **Desktop browser:** uses the browser `Notification` API and checks every 2 minutes while the tab is open, on tab visibility/resume, and at startup. Mobile browsers are marked unsupported because their `Notification` constructor behavior differs from desktop. Browsers only allow notifications in a secure context (HTTPS or `localhost`). Notifications stop when the tab is closed; true closed-tab Web Push needs a server with VAPID keys, which this repo does not include.
- **iOS:** uses the same native notification/background-task code on a best-effort basis. iOS background scheduling is opportunistic and heavily throttled, so alerts may be delayed while the app is closed.
- **Seeding and dedupe:** enabling notifications writes a pending-seed marker before any check can run. Alerts stay silent until a complete check succeeds (every saved source and YouTube channel request succeeded); that check records currently live video IDs as seen and clears the pending marker. Incomplete or failed checks leave the marker set, preventing a burst of old alerts. After setup, each newly detected live video is notified once; tapping opens YouTube.
- **Failure behavior:** pending seeding never clears on partial or failed feeds. After setup, partial feed failures still notify from successfully fetched channels while preserving existing seen IDs; a failed notification send leaves that video unseen so it retries on the next check. A known-ID storage write failure is surfaced to the caller instead of silently reporting success. Missing API keys, missing permission, or disabled notifications skip sending alerts.

## CI and Releases

GitHub Actions workflows live in `.github/workflows/` and use Bun with the frozen lockfile. See [`.github/workflows/README.md`](.github/workflows/README.md) for full details.

- **CI (`ci.yml`)** runs on pushes to `main`/`master`, pull requests targeting `main`/`master`, and manual dispatch (not on `v*` tags, since `build-and-release.yml` validates tags itself). It runs `bun run typecheck`, unit tests with `bun test`, and `bunx expo-doctor`; only after those pass does it export the web bundle with `bunx expo export --platform web`.
- **Build and Release (`build-and-release.yml`)** runs only on `v*` tag pushes and manual dispatch. It exports the web build (packaged as `web-build.zip`) and builds an Android APK for **arm64-v8a (ARMv8) only** with Gradle, then attaches both to a GitHub Release targeting the built commit. The APK is published to the GitHub Releases page; it is debug-signed/sideloadable and is not distributed through an app store (no Play Store signing or store release is configured). The release-profile APK uses the Expo Android template's bundled debug keystore, which is static in the template, so the signing certificate is stable across CI builds using the same Expo template and in-place updates normally work; uninstall first only if the keystore/template changes or you switch to a real release keystore.

Create a release by pushing a version tag:

```bash
git tag v1.0.0
git push origin v1.0.0
```

You can also run the **Build and Release** workflow manually from the Actions tab and choose `development`, `preview`, or `production` as the Android build type. `development` runs `assembleDebug` and produces `vlive-arm64-v8a-debug.apk`; `preview` and `production` are equivalent, both running `assembleRelease` and producing `vlive-arm64-v8a-release-profile.apk`. Both builds pass `-PreactNativeArchitectures=arm64-v8a`, so every produced APK targets arm64-v8a (ARMv8) only. Pushing a tag does not rewrite `app.json` or the generated Android `versionName`/`versionCode` — bump those manually if needed. The APK is signed with the debug keystore and is intended for sideloading/testing on ARMv8 devices; it is published to GitHub Releases, not an app store. Configure a real release keystore only if you later decide to distribute it through a store.

`GITHUB_TOKEN` is automatic. Secret injection into release builds is **opt-in**: the workflow only writes `.env` from the optional repository secrets `GG_API_KEY`, `HOLODEX_API_KEY`, and `WAKEPC_SERVER_URL` when the repository variable `INJECT_BUILD_SECRETS` is set to `true` (Settings → Secrets and variables → Actions → Variables). By default injection is skipped and builds contain no credentials. Because enabling it embeds those values into the resulting public `web-build.zip` and APK (and `WAKEPC_SERVER_URL` can wake PCs if the server is unauthenticated), use restricted, rotatable API keys or a proxy/runtime-provided keys, and treat published artifacts as public.
