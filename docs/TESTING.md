# NEXORA Testing

This page lists what is tested, the exact commands, and the last recorded results. A result is only listed if the command was run and its output recorded. Physical-device results are listed separately and are currently **none**.

## Commands

Run from the repository root unless noted. The backend requires a local PostgreSQL with a `nexora_test*` database; use the `db-run` wrapper so commands never target a remote database.

| Area | Command | Working directory |
|---|---|---|
| Backend build | `npm run build` | `backend` |
| Backend unit | `npm run test:unit` | `backend` |
| Backend end-to-end | `npm run test:e2e` | `backend` (needs local PostgreSQL) |
| Backend lint | `npm run lint` | `backend` |
| Frontend typecheck | `npm run typecheck` | `frontend` |
| Frontend lint | `npm run lint` | `frontend` |
| Frontend unit (Vitest) | `npm test` | `frontend` |
| Frontend build | `npm run build` | `frontend` |
| Desktop UI tests | `npm test` | `desktop` |
| Desktop UI build | `npm run build` | `desktop` |
| Desktop Rust tests | `cargo test --lib --locked` | `desktop/src-tauri` |
| Android unit tests | `./gradlew testDebugUnitTest` | `mobile-android` |
| Android debug build | `./gradlew assembleDebug` | `mobile-android` |
| Shared types build | `npm run build` | `packages/shared-types` |

## Recorded results

| Date | Where | Command | Result |
|---|---|---|---|
| 2026-12-17 | GitHub Actions, run `50006338258`, commit `57ecd0d` | all jobs in `.github/workflows/ci.yml` | 7 of 7 jobs succeeded |
| 2026-12-17 | local | backend `test:unit` | 35 tests: 29 filename policy, 6 state machine, all pass |
| 2026-12-17 | local | backend `test:e2e` | 16 pass, 0 fail (includes user-scoped transfer tests). CI job `Backend (build, unit, e2e)` also passed in run `50006338258` |
| 2026-12-17 | local | frontend `npm test` | 42 pass |
| 2026-12-17 | local | desktop `npm test` | 23 pass |
| 2026-12-17 | local | desktop `cargo test --lib` | 16 pass, 0 warnings (includes shared filename vectors) |
| 2026-12-17 | local, headless Chromium | sign-in, transfers list and detail for a signed-in user | loaded without error; not run in the Chrome extension |
| 2026-12-17 | local HTTP | cross-client transfer protocol smoke test | pair, upload in chunks, resume (409), verify, download, range (206), sender denied (403) |

The HTTP smoke script lived in the scratch folder, not the repository. Adding it as a tracked e2e test is an open task.

## Coverage by area

- **Authentication:** login, registration, refresh, logout; rejection of missing or wrong credential types.
- **Authorization:** user-scoped listing and reads; cross-user 404; device routes reject user tokens.
- **Transfers:** multi-file upload with checksum, checksum mismatch, pause and resume, cancel, 8 MiB limit, offset conflict (409), download with range, sender denied download.
- **Pairing:** single-use token, revocation cancels active transfers.
- **Filenames:** 26 shared vectors in both the TypeScript and Rust test suites.
- **State machine:** allowed and forbidden transitions.
- **Desktop Rust:** Content-Range parsing, filename rules, file hashing, chunk planning.
- **Android:** chunk planning, QR payload parsing, SHA-256.

## Not covered by automated tests

- Stale-session sweep, pairing-token expiry, suffix range, 416 range response.
- Rate limiting with the limits enabled.
- Any website browser test beyond the manual headless check. No Playwright suite is in CI.
- Android UI, permissions, foreground service and SAF behaviour. No instrumented tests.
- Desktop window behaviour, Tauri bundle, installer.
- Any LAN, Wi-Fi Direct or BLE behaviour (not implemented).
- Interrupted transfers across a real network drop.
- Files over a few megabytes end to end on a device. The 1 GB tests have not been run.

## Physical-device tests (not performed)

Tracked in `docs/DEVICE_COMPATIBILITY.md` and `docs/RELEASE_CHECKLIST.md`. Results are "not run" until each is performed and recorded here with the device model, Android version and Windows build.
