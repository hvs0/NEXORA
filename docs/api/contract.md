# NEXORA API Contract

> Generated from the running backend's OpenAPI document (`GET /api/docs-json`, OpenAPI 3.0.0) on 2026-12-17.
> Base URL: `http://<host>:4000/api/v1`. Regenerate after changing routes.
> The sections after the table are hand-written. Behaviour covered by `backend/test/e2e/pairing-transfers.e2e-spec.ts` is verified by that suite. Items without a test are marked **untested** (stale-session sweep, suffix and 416 Range cases, pairing-token expiry).

## Authentication

| Kind | Header | Issued by | Used for |
|---|---|---|---|
| User JWT | `Authorization: Bearer <accessToken>` (15 min) | `POST /auth/login`, `/auth/register`, `/auth/refresh` | Website, account, pairing-token creation, client list/revoke, `/me/transfers`, devices, notifications |
| Client credential | `Authorization: Client <clientId>:<secret>` | `POST /pairing/complete` (shown once) | Desktop and Android transfers: `/transfers/*` |

A user JWT on any `/transfers/*` route returns **401**. A client credential on `/me/transfers` or `/clients` returns **401**. These are enforced by `ClientAuthGuard` and the global `JwtAuthGuard` and covered by e2e tests.

## Routes

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/devices/{id}/telemetry` | User JWT | — |
| GET | `/devices/{id}/telemetry` | User JWT | — |
| GET | `/devices/{id}/telemetry/history` | User JWT | — |
| GET | `/devices/{id}/telemetry/latest` | User JWT | — |
| POST | `/auth/forgot-password` | Public | Send a password reset link (always responds the same way) |
| POST | `/auth/login` | Public | Log in with email and password |
| POST | `/auth/logout` | Public | Revoke the refresh token family |
| GET | `/auth/me` | User JWT | Current user profile |
| POST | `/auth/refresh` | Public | Rotate the refresh token and get a new access token |
| POST | `/auth/register` | Public | Create an account and start a session |
| POST | `/auth/resend-verification` | User JWT | Send a new email verification link |
| POST | `/auth/reset-password` | Public | Set a new password with a single-use reset token |
| POST | `/auth/verify-email` | Public | Verify the email address with a single-use token |
| GET | `/clients` | User JWT | List paired clients for the signed-in user |
| DELETE | `/clients/{id}` | User JWT | Revoke a paired client and cancel its active transfers |
| POST | `/pairing/complete` | Public | Redeem a pairing token and receive a client credential (shown once) |
| POST | `/pairing/tokens` | User JWT | Create a one-time pairing token for a QR code (signed-in user) |
| GET | `/devices` | User JWT | — |
| POST | `/devices` | User JWT | — |
| GET | `/devices/{id}` | User JWT | — |
| PATCH | `/devices/{id}` | User JWT | — |
| DELETE | `/devices/{id}` | User JWT | — |
| GET | `/devices/{id}/capabilities` | User JWT | — |
| POST | `/devices/{id}/connect` | User JWT | — |
| POST | `/devices/{id}/disconnect` | User JWT | — |
| GET | `/devices/{id}/status` | User JWT | — |
| POST | `/devices/{id}/sync` | User JWT | — |
| GET | `/devices/compare` | User JWT | — |
| GET | `/devices/discovery` | User JWT | — |
| GET | `/me/transfers` | User JWT | List the signed-in user's transfers across all their devices (paginated) |
| GET | `/me/transfers/{id}` | User JWT | Get one of the signed-in user's transfers (404 for anyone else's) |
| POST | `/transfers` | Client credential | Create a transfer session from this client to a paired receiver |
| GET | `/transfers` | Client credential | List transfers this client sent or received (paginated) |
| GET | `/transfers/{id}` | Client credential | — |
| POST | `/transfers/{id}/cancel` | Client credential | — |
| POST | `/transfers/{id}/connect` | Client credential | — |
| PUT | `/transfers/{id}/files/{fileId}/chunks` | Client credential | — |
| GET | `/transfers/{id}/files/{fileId}/content` | Client credential | — |
| GET | `/transfers/{id}/files/{fileId}/offset` | Client credential | — |
| POST | `/transfers/{id}/pause` | Client credential | — |
| POST | `/transfers/{id}/resume` | Client credential | — |
| GET | `/notifications` | User JWT | — |
| PATCH | `/notifications/{id}/read` | User JWT | — |
| POST | `/notifications/read-all` | User JWT | — |
| GET | `/healthz` | Public | Liveness probe: process is up |
| GET | `/readyz` | Public | Readiness probe: database is reachable |

## Pairing flow

1. Signed-in device calls `POST /pairing/tokens` → `{ token, expiresAt, payload }`. `payload` is the JSON string `{"v":1,"app":"nexora","token":"…"}` for the QR code. Token TTL: `PAIRING_TOKEN_TTL_SECONDS` (default 300).
2. Other device calls `POST /pairing/complete` with `{ "token", "name" (1–80 chars), "platform": "ANDROID" | "WINDOWS" }` → `201 { clientId, userId, credential, platform, name }`. `credential` is `<clientId>:<secret>` and is returned once.
3. Tokens are single-use. A replay returns **400**. Completion is throttled to 10 requests/minute per IP.
4. A desktop registers itself the same way: it creates a token with its user session and redeems it with `platform: "WINDOWS"`.

## Transfers

### Create and state

`POST /transfers` (sender client) body:

```json
{ "receiverClientId": "<uuid>", "files": [ { "name": "IMG_1.jpg", "mimeType": "image/jpeg", "sizeBytes": 123456, "sha256": "<64 hex>" } ] }
```

Limits: 1–500 files per request (`TRANSFER_MAX_FILES` caps it further, default 100); `sizeBytes` ≥ 1 and ≤ `TRANSFER_MAX_FILE_BYTES` (default 4 GiB). Names are reduced to a safe leaf name (directories and forbidden characters removed).

Status values: `QUEUED`, `CONNECTING`, `TRANSFERRING`, `VERIFYING`, `COMPLETED`, `PAUSED`, `CANCELLED`, `FAILED`, `INTERRUPTED`.

Transitions (enforced server-side): QUEUED→CONNECTING|TRANSFERRING|PAUSED|CANCELLED; CONNECTING→TRANSFERRING|INTERRUPTED|PAUSED|CANCELLED; TRANSFERRING→VERIFYING|FAILED|INTERRUPTED|PAUSED|CANCELLED; VERIFYING→COMPLETED|FAILED; PAUSED→QUEUED|CANCELLED; INTERRUPTED→QUEUED|TRANSFERRING|PAUSED|CANCELLED. COMPLETED, CANCELLED and FAILED are terminal. Sessions with no chunk activity for `TRANSFER_STALE_SECONDS` (default 300) move TRANSFERRING/CONNECTING→INTERRUPTED (**untested**).

### Chunk upload

`PUT /transfers/{id}/files/{fileId}/chunks?offset=N`

- Body: raw `application/octet-stream`. `Content-Length` is required (411 otherwise). Maximum 8 MiB (413 above that).
- `offset` must equal the server's byte count for the file. Otherwise **409** with `Offset mismatch: server expects X, received N`. Use `GET …/files/{fileId}/offset` to resume.
- Response: `{ bytesReceived, fileStatus, session }`. When the last byte arrives the server streams SHA-256 over the file; a mismatch sets the file and session to `FAILED` with `failureReason: "Checksum mismatch"`.
- Only the sender may upload. Chunks are refused (409) while PAUSED, CANCELLED, FAILED or COMPLETED.

### Download

`GET /transfers/{id}/files/{fileId}/content` (receiver only, file must be COMPLETED)

- Supports `Range: bytes=start-end`, `bytes=start-` and `bytes=-suffix` → 206 with `Content-Range`. Unsatisfiable → 416. Only `bytes=0-99` is **tested**; the other forms are **untested**.
- Returns `ETag: "<sha256>"` and `Content-Disposition` with the safe name.

### User-scoped listing (website)

`GET /me/transfers?page=1&limit=20` and `GET /me/transfers/{id}` use a user JWT. They return every transfer owned by the account across its devices. Another account's transfer id returns **404**.

## Errors

All errors have the shape `{ "statusCode", "message", "error", "path", "timestamp" }`. 64-bit counters (`sizeBytes`, `bytesReceived`, `totalBytes`, `transferredBytes`) are JSON strings.

## Not implemented

- LAN or offline direct transfer. Every transfer goes through this API over HTTP.
- Realtime transfer events. The realtime gateway exists, but no `transfer:*` events are emitted.
- Server-side notification mirroring. Notifications endpoints cover in-app notifications only.
- OpenAPI response schemas are not declared for most routes, so response shapes above are the source of truth, not the generated schema list.

## DTO schemas in OpenAPI (12)

- `CompletePairingDto`
- `CreateDeviceDto`
- `CreateTransferDto`
- `ForgotPasswordDto`
- `IngestTelemetryDto`
- `LoginDto`
- `RefreshTokenDto`
- `RegisterDto`
- `ResetPasswordDto`
- `TransferFileInputDto`
- `UpdateDeviceDto`
- `VerifyEmailDto`
