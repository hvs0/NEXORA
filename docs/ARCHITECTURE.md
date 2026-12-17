# NEXORA Architecture

Status key: **implemented** (code exists), **partial**, **planned** (see `docs/PROJECT_STATUS.md`).

## Components

| Component | Path | Stack | Status |
|---|---|---|---|
| Backend API | `backend/` | NestJS 12, Prisma 6, PostgreSQL, Socket.IO | implemented |
| Shared types | `packages/shared-types/` | TypeScript (consumed by backend) | implemented |
| Website | `frontend/` | Next.js 16 (App Router), React, Tailwind, TanStack Query, Zod | implemented |
| Windows desktop | `desktop/` (UI) + `desktop/src-tauri/` (Rust) | Tauri 2, React, Vite, reqwest, keyring | implemented, bundle not built |
| Android app | `mobile-android/` | Kotlin, Jetpack Compose, OkHttp, CameraX, ML Kit | implemented, device not tested |
| Local LAN transfer | — | — | **planned** (`docs/LOCAL_OFFLINE_MODE.md`) |

## Data flow today (server-mediated)

```
 Website (browser)      Windows app (Tauri)         Android app
   │ JWT (memory)           │ client credential         │ client credential
   │ refresh (httpOnly)     │ (Credential Manager)      │ (Keystore)
   ▼                        ▼                           ▼
 ┌───────────────────── NEXORA backend (NestJS, /api/v1) ─────────────────┐
 │ auth · users · devices · pairing · transfers · notifications · telemetry │
 │ JwtAuthGuard (users)            ClientAuthGuard (devices)               │
 │ Socket.IO /realtime (device, notification, telemetry events)            │
 └─────────────────────────────────┬───────────────────────────────────────┘
                                   ▼
                    PostgreSQL (Prisma)      transfer files on disk
                                              (TRANSFER_STORAGE_DIR, UUID paths)
```

Every file transfer in this design goes through the backend. **This is not offline transfer.** It needs internet access to the server.

## Backend modules

| Module | Responsibility |
|---|---|
| `auth` | Registration, login, JWT access tokens (15 min), rotating refresh tokens (30 days), logout, password reset and email verification |
| `users` | Profile and preferences |
| `devices` | User-owned devices and their status; uses the device adapter registry |
| `device-adapters` | Adapter interface. Only `SimulatedDeviceAdapter` is available; others are explicit "unavailable" adapters |
| `pairing` | Single-use pairing tokens (5-minute TTL); completing pairing issues a revocable client credential |
| `clients` | Paired client list and revocation, with active transfers cancelled on revoke |
| `transfers` | Transfer sessions, per-file offsets, chunked upload, verification, ranged download, stale-session sweep |
| `notifications` | Per-user notifications, read state; emits realtime events |
| `telemetry` | Readings for devices (simulated only) |
| `realtime` | Socket.IO gateway; per-user rooms |
| `audit-logs` | Records security-relevant actions |
| `mail` | Verification and reset emails |
| `health-check` | `/healthz` (process) and `/readyz` (database `SELECT 1`) |

## Transfer state machine

`QUEUED → CONNECTING → TRANSFERRING → VERIFYING → COMPLETED`, with `PAUSED`, `CANCELLED`, `FAILED` and `INTERRUPTED` transitions defined in `backend/src/modules/transfers/transfer-state.ts`. Chunks are accepted only in `QUEUED`, `CONNECTING`, `TRANSFERRING` and `INTERRUPTED`. Covered by 6 unit tests.

## Key design decisions

- **Two credential types.** Users authenticate with JWTs; devices authenticate with revocable client credentials. Neither type is accepted on the other's routes. Enforced by guards and tested.
- **User-scoped reads.** `/me/transfers` filters by the signed-in user. Other users' ids return 404.
- **Storage paths are generated.** Files are stored under UUID-derived paths, never under client-supplied names.
- **Offsets are authoritative on the server.** A chunk must start at the stored byte count, so duplicate or out-of-order uploads cannot corrupt a file.
- **Filenames** follow one shared policy (`docs/security/filename-policy.md`), checked by test vectors in the backend and the Rust desktop app.

## Frontend

Next.js App Router. Route handlers under `/api/session/*` (login, register, refresh, logout) keep the refresh token in an httpOnly cookie scoped to `/api/session`. The access token lives in memory. Data fetching uses TanStack Query hooks in `src/lib/api/hooks.ts`.

## Desktop

The Rust core (`src-tauri`) owns secrets (Windows Credential Manager via `keyring`), HTTP to the backend (`reqwest` with native TLS), file hashing and chunking. The React UI calls Tauri commands and never sees the client credential.

## Android

Compose UI over a repository layer (`data/Repositories.kt`) and an `ApiClient` (OkHttp). The transfer engine (`transfer/TransferEngine.kt`) plans chunks, resumes from the server offset, retries 408/409/429/5xx, and verifies SHA-256. Credentials are stored in `EncryptedSharedPreferences`. A foreground service (`dataSync`) runs transfers.

## Not in the architecture yet

LAN discovery, the LAN transfer server and client, Wi-Fi Direct, BLE control messages, notification relay, and production hosting. See `docs/LOCAL_OFFLINE_MODE.md` and `docs/HOSTING_COMPARISON.md`.
