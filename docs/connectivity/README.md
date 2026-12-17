# NEXORA connectivity

Status: **only the online path (through the backend) is implemented.** LAN direct transfer between the phone and the laptop is **not implemented**. Do not describe transfers as offline or peer-to-peer.

## 1. Current transfer path: via the backend over HTTP

Every file moves through the NEXORA backend:

```
Android phone ──HTTPS/HTTP──▶ NEXORA backend (Nest + PostgreSQL + disk) ──HTTP──▶ Windows laptop
   PUT chunks (≤ 8 MiB each)        stores parts, verifies SHA-256           GET content (Range supported)
```

- The sender uploads sequential chunks with `PUT /api/v1/transfers/:id/files/:fileId/chunks?offset=N`. The server accepts a chunk only at its current byte count, so retries and resumes are safe.
- When the last byte arrives, the server checks the SHA-256 against the value declared at creation. A match marks the file `COMPLETED`. A mismatch fails the session.
- The receiver downloads verified files with `GET …/content`, which supports HTTP `Range`.
- Both devices need network access to the backend. Each device authenticates with its own paired-client credential.

Full endpoint details: `docs/api/contract.md`.

### What this means in practice

- Both devices need internet or reach to the backend host. Two devices on the same Wi-Fi still send bytes through the backend.
- File size and storage are limited by the backend host: each file up to `TRANSFER_MAX_FILE_BYTES` (default 4 GiB), storage under `TRANSFER_STORAGE_DIR`.
- Resume works by re-reading the server offset (`GET …/offset`) after a disconnect. Sessions with no activity for `TRANSFER_STALE_SECONDS` (default 300) become `INTERRUPTED` and can be resumed.
- Nothing has been tested over a real mobile network or with a real phone and laptop. The verified scope is the backend e2e suite (localhost).

## 2. LAN direct transfer: not implemented

A planned mode would move bytes directly between the phone and laptop on the same local network, without the backend in the data path. It is **not built**:

- No discovery (mDNS/UDP broadcast) is implemented.
- No LAN listener or TLS pinning exists on either device.
- The backend has no LAN endpoint or handshake.
- The desktop and Android apps do not contain a LAN transport.

Until that exists, the UI must not promise offline, direct, or same-network-only transfers. When it is built, document it here and in `docs/api/contract.md` before code relies on it.

## 3. Not covered by either path

- Notification mirroring and call events (not started).
- Bluetooth (not used; no hardware was validated).
- Realtime push of transfer progress (the backend's Socket.IO gateway does not emit transfer events yet; poll `GET /transfers/:id`).
