# NEXORA API

The complete route list, DTO schemas and error shapes are in **[docs/api/contract.md](api/contract.md)**, generated from the running backend's OpenAPI document. This page explains how to use the API.

## Base URL and docs

- Base URL: `http://<host>:4000/api/v1` (local development). `/healthz` and `/readyz` are outside the prefix.
- Interactive docs: `/api/docs` (Swagger UI); machine-readable: `/api/docs-json`.

## Authentication

| Caller | Header | How it is obtained |
|---|---|---|
| Signed-in user (website, account) | `Authorization: Bearer <accessToken>` | `POST /auth/login` or `/auth/register`; refresh with `POST /auth/refresh` |
| Paired device (desktop, Android) | `Authorization: Client <clientId>:<secret>` | `POST /pairing/complete` with a pairing token; the secret is shown once |

The two types are not interchangeable. A user token on `/transfers/*` returns 401; a device credential on `/me/transfers` or `/clients` returns 401.

## Main resource groups

| Group | Who calls it | Notes |
|---|---|---|
| `/auth/*` | website | register, login, refresh, logout, verification, password reset |
| `/pairing/tokens`, `/pairing/complete` | website creates, device redeems | single use; completion is throttled to 10/min |
| `/clients` | website | list and revoke paired devices |
| `/me/transfers` | website | list and read the signed-in user's transfers |
| `/transfers/*` | desktop and Android | create, connect, pause, resume, cancel, offset, chunk upload, content download |
| `/devices/*` | website | user devices and simulated telemetry |
| `/notifications` | website | list and mark read |

## Transfer upload protocol

1. `POST /transfers` with file names, sizes and SHA-256 values (device credential).
2. `POST /transfers/{id}/connect`.
3. For each file: `GET /transfers/{id}/files/{fileId}/offset` to learn the stored byte count.
4. `PUT /transfers/{id}/files/{fileId}/chunks?offset=N` with `application/octet-stream`, `Content-Length` required, body at most 8 MiB. An offset that does not match the stored count returns 409 with the current offset.
5. After the last byte the server verifies SHA-256. A mismatch sets the file to FAILED.

Download uses `GET /transfers/{id}/files/{fileId}/content` with optional `Range: bytes=start-end` (206), and is available to the receiver only.

## Errors

Errors use one body shape from `AllExceptionsFilter`. Status codes used: 400 (validation), 401 (missing or wrong credential type), 403 (not allowed), 404 (not found or not yours), 409 (state or offset conflict), 411 (missing Content-Length on chunk upload), 413 (chunk too large), 416 (range not satisfiable), 429 (rate limited).

## Realtime

Socket.IO namespace `/realtime`, authenticated with the user's access token. Events are emitted for device, notification and telemetry changes. **Transfer progress events are not emitted yet.**

## Not in the API yet

- LAN transfer endpoints (planned: `docs/LOCAL_OFFLINE_MODE.md`).
- Notification ingestion from Android.
- Wearable hardware sync (only simulated sync exists).

## Tested vs untested

Covered by the backend e2e suite: pairing single use, authentication rejection on each route type, the full multi-file transfer with checksum, checksum mismatch, pause and resume, cancel, the 8 MiB limit, cross-user isolation, revocation, user-scoped listing.

Untested: stale-session sweep, pairing-token expiry, suffix and 416 range requests, rate-limit behaviour with limits enabled.
