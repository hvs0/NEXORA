# NEXORA — Project Status

Last updated: 2026-12-17. Environment: Windows 11, Node 24, PostgreSQL 19 (local, `127.0.0.1:5432`). Docker Desktop not running. No Android SDK/adb on this machine.

This file is the source of truth for what is verified, what is partial, and what is untested. A row is "verified" only if a test or command was actually run and its result is recorded in §3.

## 1. Where things stand

| Area | State |
|---|---|
| Backend (NestJS 12 + Prisma 6 + PostgreSQL) | Builds (`nest build`), starts, pairing and transfer endpoints verified by e2e tests and HTTP smoke tests on localhost. |
| Pairing (QR, one-time token, device credential, revoke) | **Implemented and tested on the backend.** No phone or laptop client exists yet. |
| File transfer via backend (chunked, resumable, SHA-256 verified, ranged download) | **Implemented and tested on the backend** (localhost only). |
| LAN direct transfer | **Not implemented.** See `docs/connectivity/README.md`. |
| API contract | `docs/api/contract.md` (written this session; desktop and Android code should target it). |
| Shared types (`packages/shared-types`) | Builds; consumed by backend (`AuthSession`, `ApiErrorBody`, etc.). |
| Windows desktop (`desktop/`, Tauri) | Owned by another agent. Not verified by this session. |
| Android (`mobile-android/`, Kotlin) | Owned by another agent. Not verified by this session. |
| Web (`frontend/`, Next.js) | Owned by another agent. Not verified by this session. |
| Notification mirroring, call events | **Not started.** |
| Wearable simulation | Backend simulation engine exists; not re-verified this session. Data is simulated and must be labelled as such. |
| Docker Compose | **Not written.** Docker not run. |

## 2. Database

- Migrations applied to the local test DB (`nexora_test`) and to the local dev DB (`nexora`):
  - `20261217063819_init`
  - `20261217064756_pairing_and_transfers`
- The e2e suite runs `prisma migrate deploy` against `nexora_test` only (enforced in `backend/test/e2e/prepare-test-db.cjs`, which refuses any database whose name does not start with `nexora_test`).

## 3. Test results (run this session)

All runs used `DATABASE_URL` / `TEST_DATABASE_URL` set inline to `postgresql://nexora:nexora@127.0.0.1:5432/…`.

### 3.1 Unit tests — `npm run test:unit` (backend)

**12 tests, 12 pass, 0 fail.** Node built-in runner. Files: `test/unit/transfer-state.spec.ts`, `test/unit/safe-file-name.spec.ts`.

### 3.2 End-to-end — `npm run test:e2e` (backend, `nexora_test`)

**9 tests, 9 pass, 0 fail.** Node built-in runner against the real Nest app and PostgreSQL.

| Test | Result |
|---|---|
| pairs a phone and a laptop with a single-use token | Pass |
| rejects missing, malformed and wrong client credentials | Pass |
| transfers a multi-file photo from phone to laptop with verified checksums | Pass |
| fails a transfer whose checksum does not match | Pass |
| pauses, blocks chunks while paused, and resumes | Pass |
| cancels a transfer and removes partial content | Pass |
| rejects chunks above the 8 MiB cap | Pass |
| hides other users transfers and clients (404, not 403) | Pass |
| revokes a client: its credential stops working and its active transfers are cancelled | Pass |

Fixes made to reach this result (see §6): throttling disabled for the e2e process only; one wrong expectation corrected; oversized-chunk body drained so the client receives 413 rather than a connection reset.

### 3.3 Build

`npm run build` (backend, `nest build`): **pass**.

### 3.4 Running API — HTTP smoke tests (curl, built `dist/main.js`, port 4100, local DB)

Verified by hand against the built server:

- `POST /api/v1/auth/register` → 201 with `accessToken`.
- `POST /api/v1/pairing/tokens` (Bearer) → 201 with `token`, `expiresAt`, `payload`.
- `POST /api/v1/pairing/complete` → 201 for phone (ANDROID) and laptop (WINDOWS); replay of the same token → 400.
- `POST /api/v1/transfers` without credentials → 401.
- `POST /api/v1/transfers` (sender credential, `../photo.jpg` name) → 201, name sanitised to `photo.jpg`.
- `PUT …/chunks?offset=0` 200 KB → 200; repeated `offset=0` → 409 "Offset mismatch".
- `PUT …/chunks?offset=200000` final 100 KB → 200, `fileStatus: COMPLETED`, session `COMPLETED`.
- Receiver `GET …/content` → 200, SHA-256 of downloaded bytes equals declared value.
- Receiver `GET …/content` with `Range: bytes=0-99` → 206.
- Sender `GET …/content` → 403.
- `PUT` with a 9 MiB body → 413.

Not repeated after the final edits to the docs: the server was built and run once after the code changes (build passed, smoke tests passed on that build).

### 3.5 Not run

- Physical device tests (Android phone, Windows laptop): **not run. No device access.**
- Load or concurrency tests across processes: **not run.** The per-file lock in `transfers.service.ts` is in-process only; multi-instance deployments would need a DB-level lock.
- Desktop, Android and web builds: **not run by this session** (other agents own those folders).
- Docker: not run.
- Lint (`npm run lint`): not run this session.

## 4. Known limitations

- **Transfers are online only.** Every byte goes through the backend over HTTP. LAN direct transfer is not built. Do not claim offline or peer-to-peer.
- **No device-to-device UI or client code** exists for pairing or transfer yet.
- **Per-file write lock is in-process.** Safe for one API instance only.
- **Chunk uploads are sequential per file** (offset must equal the server count). Parallel chunks for one file are not supported.
- **Oversized bodies:** the server discards up to 32 MiB of an over-limit request before answering 413. Bodies beyond that may see a connection reset. Clients must chunk at 8 MiB.
- **Rate limiting is off in the e2e suite** (`RATE_LIMIT_ENABLED=false`), so throttling itself is not covered by any test. It is on by default elsewhere; a dedicated test is still to be written.
- **Stale detection** runs every 60 s and uses `TRANSFER_STALE_SECONDS` (default 300). Interrupted sessions must be resumed by the client.
- **Transfer status is not pushed** over Socket.IO; clients must poll.
- **File storage is local disk** under `TRANSFER_STORAGE_DIR` (default `.data/transfers`, git-ignored). No object storage, no quota, no virus scanning.
- **Client credentials cannot be refreshed**; revoke and re-pair.
- Pairing QR tokens expire after 300 s and are single-use; the token is stored only as a hash.

## 5. Remaining work (ordered)

1. Desktop (Windows) and Android clients implement `docs/api/contract.md` — owned by other agents.
2. Physical-device test: pair a real phone and laptop through the backend on a real network. Not started.
3. Add a rate-limit test (throttle returns 429 when enabled).
4. Add transfer-status push over Socket.IO, or keep polling and document the interval.
5. Design and implement LAN direct transfer (discovery, transport, TLS pinning) with an ADR under `docs/connectivity/`.
6. Docker Compose for PostgreSQL (Docker not available here).
7. Notification mirroring and call events (not started; call answer/reject must not be promised without a documented platform path).
8. Web app, analytics and admin modules (never implemented).

## 6. Changes made this session (backend)

| File | Change | Why |
|---|---|---|
| `backend/src/app.module.ts` | Throttler config now uses `throttlers:` plus `skipIf` controlled by `RATE_LIMIT_ENABLED=false` | E2E tests run every flow from 127.0.0.1 and exhausted the per-IP limits (429). Default behaviour unchanged. |
| `backend/src/config/env.ts` | Added `RATE_LIMIT_ENABLED` (`true` default) | Switch for the above. |
| `backend/test/e2e/pairing-transfers.e2e-spec.ts` | Sets `RATE_LIMIT_ENABLED=false`; expected file status after the final chunk changed from `TRANSFERRING` to `COMPLETED` | The final chunk completes the file (checksum matches), so `COMPLETED` is the correct value; the old expectation was wrong. No other assertion changed. |
| `backend/src/modules/transfers/transfers.controller.ts` | For an over-limit `Content-Length`, reads and discards up to 32 MiB before throwing 413 | Responding while the client was still sending caused ECONNRESET instead of 413. |
| `.env.example` | Added pairing, transfer and rate-limit variables | Documentation. |
| `docs/api/contract.md` | Created | Contract for desktop and Android. |
| `docs/connectivity/README.md` | Created | States the online-only path honestly. |
| `docs/PROJECT_STATUS.md` | Rewritten | This file. |

Nothing has been committed. The repository has no commits yet.

## 7. Environment incident (owner must act)

The shell has a `DATABASE_URL` environment variable pointing at a **remote Neon cloud database**. An earlier `prisma migrate dev` run was sent there. Prisma stopped at a prompt to reset that database's `public` schema and did not reset it (the run was non-interactive and aborted). Prisma's output reported `[+] Added tables - orders`, which suggests that database holds an unrelated `orders` table. Nothing in this session's output shows data being dropped, but the owner of that database should confirm.

Since then, every command in this project sets `DATABASE_URL` and `TEST_DATABASE_URL` inline to `127.0.0.1`. `backend/.env` also points at `127.0.0.1`. **Action for the owner:** unset the shell `DATABASE_URL` for NEXORA work.

Local PostgreSQL 19 comes from the npm package `embedded-postgres`, installed in a scratch folder outside the repo, with its data directory in the session scratchpad. Scratch data can be lost on cleanup; it is not project data.
