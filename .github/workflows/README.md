# GitHub Actions Workflows

This repository uses GitHub Actions to run type checks and unit tests, export the web build, build an Android APK, and publish releases. All jobs use **Bun** with the frozen lockfile (`bun.lockb`). CI jobs cancel superseded runs on the same ref; release builds do not cancel in-progress runs.

## Workflows

### `ci.yml` — CI

**Triggers:**
- Push to `main` / `master` (pushes to feature branches do not trigger CI unless a PR is opened or the workflow is run manually)
- Pull requests targeting `main` / `master`
- Manual dispatch (`workflow_dispatch`)

`v*` tag pushes do not trigger CI; tag validation is handled by the `validate` job in `build-and-release.yml` (typecheck, unit tests, and Expo Doctor) to avoid duplicate validation on tags.

**Jobs:**
- **Typecheck** (15-minute timeout) — installs with `bun install --frozen-lockfile`, runs `bun run typecheck` (`tsc --noEmit`), runs unit tests with `bun test`, and runs `bunx expo-doctor` so SDK/package mismatches fail loudly.
- **Web export** (15-minute timeout, depends on `typecheck`) — sets up Node 22 and Bun, runs `bunx expo export --platform web`, and uploads the `dist/` output as the `web-preview` artifact (CI-only, kept for 7 days). It only runs when the typecheck/test job passes.

### `build-and-release.yml` — Build and Release

**Triggers:**
- Tags matching `v*`
- Manual dispatch (`workflow_dispatch`) with a `build_type` input (`development`, `preview`, or `production`)

It does not trigger on branch pushes or pull requests. Because workflows are independent and `workflow_dispatch` does not run `ci.yml` (and tag pushes no longer trigger `ci.yml`), this workflow has its own `validate` job that must pass before any build or release job runs. It uses a per-ref concurrency group with `cancel-in-progress: false` so release builds are never cancelled by a newer run.

**Jobs:**
1. **Validate** (15-minute timeout) — sets up Node 22 and Bun, runs `bun install --frozen-lockfile`, `bun run typecheck`, unit tests with `bun test`, and `bunx expo-doctor`.
2. **Build Web** (20-minute timeout) — depends on `validate`; sets up Node 22 and Bun, optionally writes `.env` only when the `INJECT_BUILD_SECRETS` repository variable is `'true'` (see below), exports the web bundle with `bunx expo export --platform web`, packages `dist/` as a single `web-build.zip`, and uploads it as the `web-build` artifact.
3. **Build Android APK** (45-minute timeout) — depends on `validate`; sets up Node 22, Bun, Java 17, and the Android SDK (compileSdk 36, build-tools 36.0.0, and NDK 27.1.12297006 from `node_modules/react-native/gradle/libs.versions.toml`; CMake 3.30.5 from `node_modules/react-native/ReactAndroid/build.gradle.kts`). It optionally writes `.env` only when `INJECT_BUILD_SECRETS` is `'true'`, runs `bunx expo prebuild --platform android --clean --no-install` before Gradle, then builds **arm64-v8a (ARMv8) only** by passing `-PreactNativeArchitectures=arm64-v8a` (the `reactNativeArchitectures` project property defined by `@react-native/gradle-plugin`'s `PropertyUtils.kt`) to both debug and release paths:
   - `development` → `./gradlew assembleDebug -PreactNativeArchitectures=arm64-v8a` → `vlive-arm64-v8a-debug.apk`
   - `preview` / `production` → `./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a` → `vlive-arm64-v8a-release-profile.apk`

   The APK is uploaded as the `android-apk` artifact from `artifacts/android/`. Build steps are not marked `continue-on-error`, so failures fail the job.

   **Signing/version caveats:** Android APKs are built for **arm64-v8a (ARMv8) only**, are debug-signed (sideloadable), and are not store-distributed (no Play Store release or store signing is configured). Debug builds use a debug keystore. Release-profile builds run `expo prebuild`, and the generated Android project signs them with the debug keystore bundled in the Expo Android template (`node_modules/expo/template.tgz` → `package/android/app/debug.keystore`). That keystore is static in the template, so the signing certificate is stable across CI runs using the same Expo template, and in-place updates normally work. Uninstall first only if the keystore/template changes or you switch to a real release keystore; a real release keystore is required for store distribution. `preview` and `production` are equivalent and both run `assembleRelease`. Pushing a tag does not rewrite `app.json` or the generated Android `versionName`/`versionCode`; bump them manually if needed.
4. **Create GitHub Release** (10-minute timeout) — runs after validation and both builds succeed, downloads the APK and `web-build.zip`, and creates a GitHub Release targeting the built commit (`target_commitish: github.sha`). `fail_on_unmatched_files: true` makes missing APK or web zip assets fail the release. The release body is deterministic (a custom body is supplied and `generate_release_notes` is not enabled). Tag pushes create a normal release; manual dispatch creates a prerelease tagged `v<package version>-build-<run number>`. The arm64-v8a APK is attached to the GitHub Releases page.

### `opencode.yml` — OpenCode

Comment-triggered helper (`/oc` or `/opencode`) that runs the OpenCode GitHub action. Requires the `OPENCODE_API_KEY` repository secret. `actions/checkout` is pinned to a commit SHA like the other workflows; `anomalyco/opencode/github@latest` is intentionally left on `@latest` because the `github/` action only exists on that repository's moving `latest` tag (it is not included in versioned release tags).

## Action Pinning and Caching

All GitHub Actions referenced by `ci.yml`, `build-and-release.yml`, and `opencode.yml`'s checkout are pinned to full 40-character commit SHAs with a trailing comment naming the release tag (for example `# v4.4.0`), rather than moving major-version tags. When upgrading an action, resolve the tag's commit SHA (peeling annotated tags) and update both the SHA and the comment.

Workflows cache dependencies with `actions/cache` (also SHA-pinned):

- **Bun install cache** — `~/.bun/install/cache` in every job that runs `bun install` (`ci.yml` typecheck/web-export; `build-and-release.yml` validate/build-web/build-android), keyed on OS + `BUN_VERSION` + `hashFiles('bun.lockb')` with a restore key on OS + Bun version.
- **Gradle caches** — `~/.gradle/caches` and `~/.gradle/wrapper` in the Android build job only, restored before Expo prebuild/Gradle runs, keyed on OS + `hashFiles('bun.lockb', 'package.json', 'app.json')` with a restore key on OS.

Cache keys use `restore-keys` so a miss (new lockfile, first run, expired cache) falls back to an older prefix or simply runs without a cache; cache steps are non-fatal on misses and do not gate job success. The Android SDK/NDK themselves are deliberately **not** cached: they are large (hundreds of MB to GB), installed and licensed by `android-actions/setup-android`, and caching them is fragile across runner images/package versions.

## Required Secrets

| Secret | Required for | Notes |
|--------|--------------|-------|
| `GITHUB_TOKEN` | Release creation | Automatically provided by GitHub Actions; no setup needed. |
| `OPENCODE_API_KEY` | OpenCode workflow | Only needed if you use the `opencode.yml` comment workflow. |

### Optional build-time secrets (opt-in)

The web and Android build jobs in `build-and-release.yml` only write a temporary `.env` when the repository variable `INJECT_BUILD_SECRETS` is set to `'true'`:

1. Configure secrets under **Settings → Secrets and variables → Actions → New repository secret**.
2. Enable injection by creating a repository **variable** (not a secret) named `INJECT_BUILD_SECRETS` with value `true` under **Settings → Secrets and variables → Actions → Variables**.

By default `INJECT_BUILD_SECRETS` is unset, so secret injection is skipped and builds contain no credentials (API-backed features receive empty values). Because `build-and-release.yml` only runs on `v*` tags and manual dispatch, these secrets are not exposed to pull requests or arbitrary branch pushes.

| Secret | Maps to |
|--------|---------|
| `GG_API_KEY` | `GG_API_KEY` |
| `HOLODEX_API_KEY` | `HOLODEX_API_KEY` |
| `WAKEPC_SERVER_URL` | `WAKEPC_SERVER_URL` |

> **Credential exposure warning:** Enabling `INJECT_BUILD_SECRETS` embeds these values into published build artifacts (`web-build.zip` and the APK). `react-native-dotenv` inlines values into the compiled JavaScript and native bundles, so any key written to `.env` at build time can be extracted from the resulting web zip or APK. In particular, `WAKEPC_SERVER_URL` can be used to wake PCs if the WakePC server has no authentication. Prefer restricted, rotatable API keys, an authenticating proxy, or runtime-provided keys instead of baking credentials into artifacts; do not publish bundles or APKs containing private or broadly privileged credentials.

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
2. Choose a branch and a `build_type` (`development` builds `vlive-arm64-v8a-debug.apk`; `preview`/`production` build `vlive-arm64-v8a-release-profile.apk`, both for arm64-v8a only and debug-signed; the release-profile APK uses the Expo template's bundled debug keystore).
3. The workflow builds the artifacts and creates a prerelease tagged `v<package version>-build-<run number>` targeting the workflow commit, publishing the APK to the GitHub Releases page.

## Build Outputs

| Platform | Workflow artifact | Release asset |
|----------|-------------------|---------------|
| Android (arm64-v8a / ARMv8 only, debug-signed, sideloadable) | `android-apk` (`vlive-arm64-v8a-debug.apk` or `vlive-arm64-v8a-release-profile.apk`) | APK attached to GitHub Release |
| Web | `web-preview` (CI only, `dist/`) | `web-build.zip` (from Build and Release) |

## Troubleshooting

- **Frozen lockfile failure** — run `bun install` locally and commit the updated `bun.lockb`; CI never modifies the lockfile.
- **TypeScript, test, or Expo Doctor errors** — run `bun run typecheck`, `bun test`, and `bunx expo-doctor` locally before pushing.
- **Android build fails** — the workflow runs `expo prebuild` before Gradle; check prebuild and Gradle logs. Java 17 and Android platform 36/build-tools 36.0.0/NDK 27.1.12297006/CMake 3.30.5 are set up by the workflow.
- **Release fails on unmatched files** — the release job requires both the APK glob and `web-build.zip`; a missing artifact from either build fails the release.
- **Missing API data in built app** — secret injection is opt-in; configure the optional `GG_API_KEY`, `HOLODEX_API_KEY`, and `WAKEPC_SERVER_URL` secrets and set the repository variable `INJECT_BUILD_SECRETS` to `true` (note the credential exposure warning above).

## Related Configuration

- `package.json` — dependencies and scripts (`start`, `android`, `ios`, `web`, `typecheck`, `test`)
- `bun.lockb` — Bun lockfile (tracked; `package-lock.json` is not used)
- `app.json` — Expo app configuration
- `eas.json` — EAS build profiles (not used by the current workflows)
- `.env.example` — required environment variables (copy to `.env` locally)
