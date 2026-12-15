# GitHub Actions Workflows

This repository uses GitHub Actions to run type checks, export the web build, build an Android APK, and publish releases. All jobs use **Bun** with the frozen lockfile (`bun.lockb`).

## Workflows

### `ci.yml` — CI

**Triggers:**
- Push to `main` / `master` (pushes to feature branches do not trigger CI unless a PR is opened or the workflow is run manually)
- Pull requests targeting `main` / `master`
- Tags matching `v*`
- Manual dispatch (`workflow_dispatch`)

**Jobs:**
- **Typecheck** — installs with `bun install --frozen-lockfile`, runs `bun run typecheck` (`tsc --noEmit`), and runs `bunx expo-doctor` so SDK/package mismatches fail loudly.
- **Web export** — sets up Node 22 and Bun, runs `bunx expo export --platform web`, and uploads the `dist/` output as the `web-preview` artifact (CI-only, kept for 7 days).

### `build-and-release.yml` — Build and Release

**Triggers:**
- Tags matching `v*`
- Manual dispatch (`workflow_dispatch`) with a `build_type` input (`development`, `preview`, or `production`)

It does not trigger on branch pushes or pull requests. Because workflows are independent and `workflow_dispatch` does not run `ci.yml` (and tag pushes run both workflows concurrently), this workflow has its own `validate` job that must pass before any build or release job runs.

**Jobs:**
1. **Validate** — sets up Node 22 and Bun, runs `bun install --frozen-lockfile`, `bun run typecheck`, and `bunx expo-doctor`.
2. **Build Web** — depends on `validate`; sets up Node 22 and Bun, writes `.env` from optional secrets, exports the web bundle with `bunx expo export --platform web`, packages `dist/` as a single `web-build.zip`, and uploads it as the `web-build` artifact.
3. **Build Android APK** — depends on `validate`; sets up Node 22, Bun, Java 17, and the Android SDK (compileSdk 36, build-tools 36.0.0, and NDK 27.1.12297006 from `node_modules/react-native/gradle/libs.versions.toml`; CMake 3.30.5 from `node_modules/react-native/ReactAndroid/build.gradle.kts`). It runs `bunx expo prebuild --platform android --clean --no-install` before Gradle, then builds **arm64-v8a (ARMv8) only** by passing `-PreactNativeArchitectures=arm64-v8a` (the `reactNativeArchitectures` project property defined by `@react-native/gradle-plugin`'s `PropertyUtils.kt`) to both debug and release paths:
   - `development` → `./gradlew assembleDebug -PreactNativeArchitectures=arm64-v8a` → `vlive-arm64-v8a-debug.apk`
   - `preview` / `production` → `./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a` → `vlive-arm64-v8a-release-profile.apk`

   The APK is uploaded as the `android-apk` artifact from `artifacts/android/`. Build steps are not marked `continue-on-error`, so failures fail the job.

   **Signing/version caveats:** Android APKs are built for **arm64-v8a (ARMv8) only**, are debug-signed (sideloadable), and are not store-distributed (no Play Store release or store signing is configured). The generated Android project signs release-profile builds with the debug keystore, so the release-profile APK is for sideloading/testing unless you configure a real release keystore. `preview` and `production` are equivalent and both run `assembleRelease`. Pushing a tag does not rewrite `app.json` or the generated Android `versionName`/`versionCode`; bump them manually if needed.
4. **Create GitHub Release** — runs after validation and both builds succeed, downloads the APK and `web-build.zip`, and creates a GitHub Release targeting the built commit (`target_commitish: github.sha`). `fail_on_unmatched_files: true` makes missing APK or web zip assets fail the release. Tag pushes create a normal release; manual dispatch creates a prerelease tagged `v<package version>-build-<run number>`. The arm64-v8a APK is attached to the GitHub Releases page.

### `opencode.yml` — OpenCode

Comment-triggered helper (`/oc` or `/opencode`) that runs the OpenCode GitHub action. Requires the `OPENCODE_API_KEY` repository secret.

## Required Secrets

| Secret | Required for | Notes |
|--------|--------------|-------|
| `GITHUB_TOKEN` | Release creation | Automatically provided by GitHub Actions; no setup needed. |
| `OPENCODE_API_KEY` | OpenCode workflow | Only needed if you use the `opencode.yml` comment workflow. |

### Optional build-time secrets

The web and Android build jobs in `build-and-release.yml` write a temporary `.env` from these optional repository secrets before bundling. Because `build-and-release.yml` only runs on `v*` tags and manual dispatch, these secrets are not exposed to pull requests or arbitrary branch pushes. Without them the app still builds, but API-backed features receive empty values.

| Secret | Maps to |
|--------|---------|
| `GG_API_KEY` | `GG_API_KEY` |
| `HOLODEX_API_KEY` | `HOLODEX_API_KEY` |
| `WAKEPC_SERVER_URL` | `WAKEPC_SERVER_URL` |

Configure them under **Settings → Secrets and variables → Actions → New repository secret**.

> **Credential exposure warning:** `react-native-dotenv` inlines values into the compiled JavaScript and native bundles, so any key written to `.env` at build time can be extracted from the resulting web zip or APK. Use restricted, rotatable API keys, avoid private or broadly privileged keys, and do not publish web bundles or APKs that contain private credentials.

## Usage

### Automatic CI
Open a pull request against `main`/`master` (or push to `main`/`master`); CI runs automatically. Feature-branch pushes alone do not trigger CI.

### Release from a tag
```bash
git tag v1.0.0
git push origin v1.0.0
```

This runs the Build and Release workflow: exports and zips the web build, builds the arm64-v8a-only Android APK with Gradle, and publishes a GitHub Release with the APK and `web-build.zip` attached.

### Manual build / release
1. Go to **Actions → Build and Release → Run workflow**.
2. Choose a branch and a `build_type` (`development` builds `vlive-arm64-v8a-debug.apk`; `preview`/`production` build `vlive-arm64-v8a-release-profile.apk`, both for arm64-v8a only with the debug keystore).
3. The workflow builds the artifacts and creates a prerelease tagged `v<package version>-build-<run number>` targeting the workflow commit, publishing the APK to the GitHub Releases page.

## Build Outputs

| Platform | Workflow artifact | Release asset |
|----------|-------------------|---------------|
| Android (arm64-v8a / ARMv8 only, debug-signed, sideloadable) | `android-apk` (`vlive-arm64-v8a-debug.apk` or `vlive-arm64-v8a-release-profile.apk`) | APK attached to GitHub Release |
| Web | `web-preview` (CI only, `dist/`) | `web-build.zip` (from Build and Release) |

## Troubleshooting

- **Frozen lockfile failure** — run `bun install` locally and commit the updated `bun.lockb`; CI never modifies the lockfile.
- **TypeScript or Expo Doctor errors** — run `bun run typecheck` and `bunx expo-doctor` locally before pushing.
- **Android build fails** — the workflow runs `expo prebuild` before Gradle; check prebuild and Gradle logs. Java 17 and Android platform 36/build-tools 36.0.0/NDK 27.1.12297006/CMake 3.30.5 are set up by the workflow.
- **Release fails on unmatched files** — the release job requires both the APK glob and `web-build.zip`; a missing artifact from either build fails the release.
- **Missing API data in built app** — configure the optional `GG_API_KEY`, `HOLODEX_API_KEY`, and `WAKEPC_SERVER_URL` secrets.

## Related Configuration

- `package.json` — dependencies and scripts (`start`, `android`, `ios`, `web`, `typecheck`)
- `bun.lockb` — Bun lockfile (tracked; `package-lock.json` is not used)
- `app.json` — Expo app configuration
- `eas.json` — EAS build profiles (not used by the current workflows)
- `.env.example` — required environment variables (copy to `.env` locally)
