# NEXORA Integration Audit

Audit date: 2026-12-17 (session time, local). Repository: `C:\Users\LENOVO\nexora`, branch `main`, **no commits**, everything untracked.

Each result lists the command and its exit code, or says it was not run. Agent-reported results are labelled as such. No physical phone or laptop was used, so nothing here proves device behaviour.

## 1. Executive summary

- **Verified:** backend builds and passes unit and end-to-end tests; the user-scoped transfers route works for a normal login token, and the original 401 mismatch is fixed; the frontend loads the transfers list and detail page for a signed-in user; the desktop's Rust code compiles and its 15 unit tests pass; a live cross-client transfer (pair, chunked upload, resume, verify, download) works over HTTP against the running backend.
- **Fixed in this session:** the web Transfers page's 401 (cause: the transfer routes accepted only client credentials and skipped JWT validation); two Rust test failures that exposed a real Windows path-handling gap (`C:evil.exe` was accepted as a file name).
- **Agent-reported only:** Android build (`assembleDebug`) and 29 JVM unit tests. The APK exists. I did not re-run Gradle.
- **Not verified:** any runtime behaviour of the desktop or Android apps (GUI, tray, keychain, camera, SAF, foreground service); the Tauri bundle; pairing or transfer between real devices.
- **Partly implemented:** LAN/offline direct transfer (desktop server and Android protocol client, unit-tested; no UI or device test yet). **Not implemented:** realtime transfer events, server-side notification mirroring, Docker Compose.

## 2. Root cause of the Transfers 401 (traced)

1. **Token issuance.** `POST /auth/login` returns `accessToken` (HS256, `JWT_ACCESS_SECRET`, 15 min). The frontend's BFF keeps the refresh token in an httpOnly cookie and the access token in memory, and sends `Authorization: Bearer <accessToken>`.
2. **Global guards.** `AppModule` registers `JwtAuthGuard` as `APP_GUARD`. It returns `true` immediately when the handler or class has `@Public()`, otherwise it runs passport's `jwt` strategy.
3. **The mismatch.** `TransfersController` (`backend/src/modules/transfers/transfers.controller.ts`) was decorated `@Public()` at class level, so `JwtAuthGuard` skipped it. The only remaining guard, `ClientAuthGuard`, accepted only `Authorization: Client <id>:<secret>`. For a `Bearer` header it threw `UnauthorizedException('Client credential required')`.
4. **Result:** every user token reached `GET /transfers` unchecked and was rejected by design. The JWT was never validated, and `req.user` was never set. This is why the probe returned 401 (verified, §4.2).

**Fix:** a separate `MeTransfersController` at `/me/transfers` that is **not** public and uses no client guard, so the global JWT guard validates the token and `@CurrentUser()` supplies the user. Its service methods filter on `userId` only. Another account's transfer id returns 404. The client routes are unchanged and still reject user tokens (401, covered by an e2e test). The frontend hooks now call `/me/transfers`.

## 3. Build and test results

| Component | Command | Exit | Result | Run by |
|---|---|---|---|---|
| Backend | `npx nest build` | 0 | builds | audit (final build after changes) |
| Backend | `npx tsc --noEmit -p tsconfig.json` | 0 | clean | audit |
| Backend unit | `npm run test:unit` | 0 | 12 / 12 pass | audit (earlier run; unit sources unchanged since) |
| Backend e2e | `npm run test:e2e` | 0 | **16 / 16 pass** (includes 7 new `/me/transfers` tests) | audit |
| Frontend | `npx tsc --noEmit` | 0 | clean | audit |
| Frontend | `npm run lint` | 0 | 0 errors | audit |
| Frontend | `npm test` (Vitest) | 0 | 42 / 42 pass | audit (after hook change) |
| Frontend | `npm run build` (Next 16) | 0 | builds | audit (after hook change) |
| Desktop frontend | `npm test` (Vitest) | 0 | 23 / 23 pass | audit |
| Desktop frontend | `npm run build` | 0 | builds | audit |
| Desktop Rust | `cargo +stable-x86_64-pc-windows-msvc check` | 0 | 0 errors, 0 warnings | audit (before fixes below) |
| Desktop Rust | `cargo +stable-x86_64-pc-windows-msvc test --lib` (first run) | 101 | **13 pass, 2 fail** (see §5) | audit |
| Desktop Rust | same, after fixes | 0 | **15 / 15 pass**, 0 warnings | audit |
| Desktop Tauri bundle | `npm run tauri build` | not run | — | — |
| Android | `./gradlew testDebugUnitTest` | — | 29 pass (ChunkPlanner 12, QrPayload 13, Sha256 4) | **agent-reported** |
| Android | `./gradlew assembleDebug` | — | BUILD SUCCESSFUL; `app-debug.apk` present (34.9 MB) | **agent-reported**; APK file existence checked by audit |

Rust toolchain: the MSVC toolchain's manifest was missing (interrupted install). It was reinstalled with `rustup toolchain install stable-x86_64-pc-windows-msvc --force` (exit 0). No global default toolchain is set; checks use an explicit `+stable-x86_64-pc-windows-msvc`. Visual Studio Build Tools 2022 (17.14.38010.16, VC tools present) was still installing during this audit and was not interrupted.

## 4. Integration verification

### 4.1 Live backend routes (before and after fix)

Built backend, local database, user JWT from `POST /auth/login`:

| Route | Caller | Before | After |
|---|---|---|---|
| `GET /transfers` | frontend (old) | **401** | 401 (correct: client-only route) |
| `GET /me/transfers?page=1&limit=20` | frontend (new) | — | **200** |
| `GET /me/transfers/{id}` | frontend detail (new) | — | **200** (own id) |
| `GET /clients`, `/devices`, `/notifications` | frontend | 200 | 200 |
| `POST /pairing/tokens` | frontend, desktop | 201 | 201 |
| No token on `/me/transfers` | — | — | **401** |

### 4.2 Browser check (headless Chromium via Playwright)

The Claude-in-Chrome extension was not connected, so this used a local Playwright Chromium. Seeded user: a test account created through the API, one QUEUED transfer with one file.

- Sign-in through the real login form → `POST /api/session/login` 200 → redirect to `/dashboard`.
- `/transfers`: `GET /me/transfers?page=1&limit=20` 200. Rendered row: status Queued, files 1, progress "0 B of 5 B", created timestamp, Details link. No error text.
- Details (`/transfers/{id}`): `GET /me/transfers/{id}` 200. Shows `hello.txt`, status, progress, timeline, file list and checksum.
- Before the fix the same page showed "Could not load transfers". Earlier in this run, a CORS misconfiguration (backend allowed only `localhost:3000`) also blocked the browser; resolved by `CORS_ORIGINS` including `localhost:3100` for the test backend only. Dev default still `localhost:3000`.

### 4.3 Cross-client smoke test (protocol, not the apps)

Script run against the live backend (`smoke.mjs`, not in the repo). Results:

- Pair Android → 201; pair Windows → 201.
- Create transfer (sender = Android) → 201, QUEUED.
- Upload 2.5 MB in three 1 MiB chunks with exact offsets → 200 each; session → COMPLETED.
- Stale-offset chunk → **409**; offset endpoint → `bytesReceived 2500000`, `COMPLETED`.
- Receiver download → 200, bytes match the original SHA-256.
- `Range: bytes=0-99` → 206, 100 bytes.
- Sender download → **403**.
- User `/me/transfers` → total 1.

This verifies the wire protocol the desktop and Android apps use. It does **not** verify the apps themselves.

## 5. Defects found and fixed in this audit

| # | Area | Defect | Evidence | Fix |
|---|---|---|---|---|
| F-1 | Backend auth | Transfers 401 for signed-in users (§2) | probe 401; browser "Could not load" | `/me/transfers` user-scoped controller + e2e tests |
| F-2 | Desktop Rust | `safe_file_name("C:evil.exe")` returned `evil.exe`. On Windows `Path` strips the drive prefix, so a colon-bearing name was accepted | `cargo test` panic, `files.rs:144` | reject `:` and control characters before path parsing |
| F-3 | Desktop Rust | `parse_content_range_total("bytes */1000")` returned `Some(1000)`. Only `bytes start-end/total` is a valid success header | `cargo test` panic, `files.rs:133` | strict parser; only used on successful 206 responses, so no behaviour change for valid responses |

Both Rust fixes were tested: the test that failed now passes, and all 15 tests pass.

## 6. Security and configuration

- **Client credentials** (`<clientId>:<secret>`): stored hashed (SHA-256), shown once, revocable. Verified by e2e (revocation → 401; active transfers cancelled).
- **User tokens:** `/me/transfers` enforces ownership by `userId`. Verified by e2e isolation test (Bob gets empty list and 404 for Alice's id) and by the live probe.
- **Desktop** stores its client credential and refresh token in Windows Credential Manager; the webview receives only the client id. Flow documented in `docs/security/desktop-credentials.md` (verified from source; not exercised on Windows GUI).
- **Frontend** keeps the refresh token in an httpOnly, SameSite=Lax cookie scoped to `/api/session`, and the access token in memory. Verified by the browser run.
- **Secrets:** `backend/.env` is gitignored. No secrets found in client source (grep).
- **CORS:** backend default `CORS_ORIGINS=http://localhost:3000` does not include the frontend's port 3100; use `.env` for other ports. Not a vulnerability; a configuration note.
- **Rate limits:** disabled only in the e2e file (`RATE_LIMIT_ENABLED=false`) and in the local smoke run. Production default `true`. The limit itself is **untested**.
- **Shell `DATABASE_URL`** points at a remote Neon database that an earlier `migrate dev` reached. The run was non-destructive, but the owner should confirm nothing was lost and unset it for NEXORA work.
- **Upload path safety:** names reduced to safe leaf names; storage paths are generated from UUIDs; chunk size capped at 8 MiB; body length checked. Covered by unit and e2e tests.
- **Desktop `safe_file_name` vs backend `safeFileName` differ:** the backend replaces forbidden characters; the desktop rejects names containing `:`. Both are safe; behaviour differs for inputs such as `a:b.txt`. Recommend aligning on replace-or-reject (open item).

## 7. Configuration and repository

- `.env.example` lists every backend variable (including `PAIRING_TOKEN_TTL_SECONDS`, `TRANSFER_*`, `RATE_LIMIT_ENABLED`) and the frontend's `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_WS_URL`. `NEXT_PUBLIC_WS_URL` is unused (no WebSocket client yet).
- Lockfiles: root `package-lock.json` (workspaces: `backend`, `packages/shared-types`), separate `frontend/package-lock.json` and `desktop/package-lock.json`. The frontend and desktop are not workspace members, so dependency versions are not shared.
- `@nexora/shared-types` is consumed only by the backend. Frontend and desktop mirror types by hand. Drift risk (open item).
- `.gitignore` coverage (checked with `git check-ignore -v`): root ignores `.env*`, `dist/`, `dist-test/`, `node_modules/`, `*.tsbuildinfo`, `mobile-android/local.properties`, `mobile-android/build/`, keystores; `desktop/.gitignore` ignores `src-tauri/target` and `dist`; `frontend/.gitignore` ignores `.next`.
- No `docker-compose.yml`. Docker Desktop is installed but its daemon is not running, so no containerised setup was tested.
- Migrations: two (`20261217063819_init`, `20261217064756_pairing_and_transfers`), applied to the development and test databases. Not tested against an empty production database.

## 8. Documents produced or updated

- `docs/api/contract.md`: generated from the running backend's OpenAPI document (41 paths, 46 operations, 12 DTO schemas), with hand-written sections for auth, pairing, transfer state, chunk and download rules. Items without tests are marked **untested**.
- `docs/security/desktop-credentials.md`: desktop credential acquisition, use, refresh and removal (from source).
- `docs/INTEGRATION_AUDIT.md`: this file.

## 9. Passed, failed and unverified

**Passed (verified by commands in this session)**
- Backend build, unit (12/12), e2e (16/16).
- Frontend typecheck, lint, tests (42/42), build.
- Desktop frontend tests (23/23) and build.
- Desktop Rust: `cargo check` (0 warnings) and `cargo test --lib` (15/15 after fixes).
- `/me/transfers` auth, isolation and listing (e2e and live).
- Frontend transfers list and detail for a signed-in user (headless browser).
- Cross-client transfer protocol over HTTP (live smoke).

**Failed and fixed in this session**
- Web Transfers 401 (F-1).
- Rust `safe_file_name` colon acceptance (F-2).
- Rust Content-Range parser accepting `bytes */total` (F-3).

**Failed, not yet fixed**
- None outstanding from the commands run. The Tauri bundle has not been attempted.

**Unverified**
- Desktop GUI, tray, autostart, Credential Manager at runtime, the Tauri bundle (`npm run tauri build`), and any real transfer driven by the desktop app.
- Android: Gradle results are agent-reported; no runtime behaviour, no emulator boot, no backend run, no device.
- Pairing a real phone with a real PC, camera QR scanning, SAF uploads, foreground-service limits on Android 14/15.
- Rate limiting in production configuration; stale-session sweep; pairing-token expiry; suffix and 416 Range cases; Windows-side `pairing/complete` by a second device.
- Migrations on an empty production database.
- Docker Compose (not written).

**Not implemented (outstanding, not claimed)**
- LAN/offline direct transfer: protocol implemented and unit-tested on both sides; UI and device tests outstanding.
- Realtime `transfer:*` events (the gateway exists; nothing emits).
- Server-side notification mirroring.

## 10. Prioritised next steps

1. **Run the Tauri bundle** once Build Tools finish (`npm run tauri build` in `desktop/`), and record exit code and artifact paths.
2. **Run the Android Gradle commands yourself** (`./gradlew testDebugUnitTest assembleDebug`) and record results here.
3. **Align file-name policy** between backend (`safeFileName` replaces) and desktop (`safe_file_name` rejects) — pick one.
4. **Emit transfer events** over the realtime gateway, or remove `transfer:*` from the spec.
5. **Decide on LAN transfer** and notification mirroring; both are outstanding design work.
6. **Consolidate shared types** (`@nexora/shared-types`) for frontend and desktop, or generate from OpenAPI.
7. **Add `docker-compose.yml`** and verify it once Docker is running.
8. **Hardware tests:** pair a real phone with a real PC; transfer a 1 GB file both ways.
9. **Before the first commit:** `git status` to confirm no `.env`, keystore, or `local.properties` is staged; owner to confirm the Neon database.

## Phase B re-audit (2026-12-17, against `develop` at `1cd96e2`)

Every item below was checked in source. "Gap" means the requirement is not implemented; nothing was faked.

| Requirement | Finding | Evidence |
|---|---|---|
| Android-to-Windows pairing | Server-mediated only: user creates a pairing token, the device redeems it at `/pairing/complete`. No offline pairing | `backend/src/modules/pairing/*`, `mobile-android/.../data/Repositories.kt` line 50 |
| Device authentication | Revocable client credential (`clientId:secret`, SHA-256 stored) | `backend/src/modules/clients/client-auth.ts` |
| Local network discovery | **Gap.** No mDNS, NSD, or UDP discovery code in any app | grep across `backend/src`, `desktop/src-tauri/src`, `mobile-android/app/src`, `frontend/src`, `packages` found no match |
| Offline connectivity | **Gap.** Every transfer call targets the backend base URL | `TransferEngine.kt`, `desktop/src-tauri/src/transfers.rs` |
| File upload | Implemented server-mediated: chunked PUT with offset | `transfers.controller.ts`, `TransferEngine.kt` `sendChunk`, `transfers.rs` `upload_file` |
| File download | Implemented server-mediated with HTTP Range; receiver only | `transfers.controller.ts`, `transfers.rs` `download_file` |
| Chunked transfers | 8 MiB server cap; Android plans chunks with `ChunkPlanner`; desktop uses `next_chunk_len` | `config`, `ChunkPlanner.kt`, `files.rs` |
| Resume after interruption | Implemented from server offset; Android retries 408/409/429/5xx; desktop resumes `.part` via Range | `TransferEngine.kt` lines 131–208, `transfers.rs` lines 121–193 |
| SHA-256 verification | Implemented on server, desktop, and Android | `transfers.service.ts` `verifyFile`, `files.rs` `sha256_file`, `Sha256.kt` |
| Progress and error handling | Server reports progress; Android and desktop display it. No realtime transfer events are emitted | `realtime.service.ts` callers do not include transfers |
| Permission handling | Android declares INTERNET, ACCESS_NETWORK_STATE, CAMERA, POST_NOTIFICATIONS, FOREGROUND_SERVICE, FOREGROUND_SERVICE_DATA_SYNC, and WRITE_EXTERNAL_STORAGE (API 26–28 only); runtime request flow for each not verified on a device | `mobile-android/app/src/main/AndroidManifest.xml` |
| Notification mirroring | **Stub.** Captures notifications into memory only; nothing persisted or sent | `NotificationMirrorService.kt` (self-described stub) |
| Security and user isolation | User-scoped `/me/transfers`; cross-user returns 404; device and user credential types rejected on each other's routes | `me-transfers.controller.ts`, e2e tests |
| Password hashing | bcryptjs, **not Argon2 as specified** | `auth.service.ts` |
| Rate limiting | Throttler 300 req/min global; stricter on auth routes | `app.module.ts`, `auth.controller.ts` |
| Helmet | Applied to all routes | `app.module.ts` `consumer.apply(helmet())` |
| Wearable telemetry | Simulated only; labelled as simulated in the UI | `device-adapters/simulated-device.adapter.ts`, `frontend/.../wearables/page.tsx` |

### Gaps to close, in priority order

1. Offline LAN transfer (discovery, pairing, transport, recovery): `docs/LOCAL_OFFLINE_MODE.md`.
2. Realtime transfer events from `transfers.service.ts`.
3. Android notification pipeline (currently in-memory stub).
4. Argon2 decision: adopt Argon2, or record bcryptjs as an accepted deviation in `docs/SECURITY.md`.
5. Runtime permission flows and foreground-service behaviour on a physical phone.
