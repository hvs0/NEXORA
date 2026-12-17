# Release Checklist

Use this for each release. Record evidence in `docs/TESTING.md` and tick a box only when the evidence exists.

## Before tagging

- [ ] All CI jobs pass on the release commit (link the run).
- [ ] `develop` merged into `main` via a pull request with test evidence.
- [ ] `CHANGELOG.md` updated with user-visible changes and known limitations.
- [ ] Version numbers bumped in `backend/package.json`, `frontend/package.json`, `desktop/package.json`, `desktop/src-tauri/tauri.conf.json`, `mobile-android/app/build.gradle.kts`.
- [ ] Secret scan of tracked files shows no credentials (`docs/SECURITY.md`).
- [ ] No `.env`, keystore, `local.properties`, `node_modules`, `dist`, `target`, or `.next` in the tree.
- [ ] `docs/PROJECT_STATUS.md` and `docs/PRODUCTION_READINESS.md` updated.

## Backend and website

- [ ] Migrations reviewed; no destructive migration; tested on a copy of production-shaped data.
- [ ] `/healthz` and `/readyz` return 200 on the staging environment.
- [ ] Login, register, refresh and logout verified on staging.
- [ ] CORS allow-list contains only the production website origin.
- [ ] Rate limits enabled (`RATE_LIMIT_ENABLED` not `false`).

## Desktop (Windows)

- [ ] `npm run tauri build` succeeds; MSI and NSIS artifacts produced.
- [ ] Installer installs on a clean Windows machine; app launches; sign-in works.
- [ ] Transfer upload and download work against staging.
- [ ] Uninstall removes the app; credentials removed from Credential Manager.
- [ ] Installer hash recorded in the release notes.

## Android

- [ ] `./gradlew testDebugUnitTest` passes.
- [ ] Release build signed with a keystore stored outside the repository.
- [ ] Fresh install and upgrade from the previous version both succeed.
- [ ] Permissions requested only when needed; denial handled.
- [ ] Transfer works on a physical device against staging.
- [ ] APK hash recorded in the release notes.

## Cross-device (physical)

- [ ] Pairing with a real phone and laptop.
- [ ] Two-way transfer, SHA-256 verified.
- [ ] Interrupted transfer resumed and verified.
- [ ] 1 GB transfer both ways.

## After release

- [ ] Git tag created on `main`.
- [ ] GitHub Release published with the installer and APK attached.
- [ ] Rollback steps confirmed (`docs/DEPLOYMENT.md`).
