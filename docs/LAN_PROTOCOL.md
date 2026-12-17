# LAN Transfer Protocol (v1)

Status: **implemented on the Windows laptop** (`desktop/src-tauri/src/lan/`), covered by 72 Rust tests run with `cargo test --lib`, including loopback tests for approval, pairing confirmation, peer refusal, large files, two phones, restart and interface changes. The Android client (`mobile-android`, `lan/`) is implemented against this protocol and covered by JVM tests against an in-memory laptop. **Nothing here has been tested between a physical phone and laptop.**

This protocol never contacts the NEXORA backend or the internet.

## Transport

- HTTPS on TCP port **47823** of the laptop, bound only to **private interfaces**, never to `0.0.0.0`:
  - loopback `127.0.0.1` (always);
  - each local IPv4 address in `10/8`, `172.16/12`, `192.168/16` or link-local `169.254/16`.
  - Public, CGNAT (`100.64/10`), multicast, IPv6 and every other address are never bound.
  - The laptop re-checks its interfaces every 10 seconds, adds listeners for new private addresses and stops listening on addresses that disappear. Bind failures (port in use, blocked by permission or firewall, address unavailable) are reported in the desktop app status with a reason. They are not silent.
- TLS with a self-signed certificate created on the laptop. Clients must **pin** the SHA-256 fingerprint of the DER certificate (`fp`). No certificate authority is used.
- Base path: `/lan/v1`.

## Discovery (mDNS)

- Service type: `_nexora-lan._tcp.local.`
- Instance name: `NEXORA-<first 12 alphanumeric characters of device id>`.
- TXT records: `v` = `1`, `id` = laptop device id, `name` = display name (≤ 64 chars), `fp` = certificate fingerprint (64 lower-case hex).
- Discovery shows a candidate device only. It does not make the device trusted. Trust comes from pairing.

## Pairing (offline, QR code)

1. The laptop starts a ticket: a random 32-byte secret, valid **120 seconds**, usable **once**, and locked after **5** failed proofs.
2. The laptop shows a QR code whose text is JSON:

```json
{ "v": 1, "app": "nexora-lan", "id": "<laptop id>", "name": "<laptop name>",
  "port": 47823, "fp": "<64 hex>", "secret": "<base64url 32 bytes>", "addrs": ["192.168.x.y"] }
```

3. The phone connects to one of `addrs` on `port` and **must** reject the connection unless the presented certificate's SHA-256 equals `fp`. A mismatch is a hard stop.
4. The phone sends `POST /lan/v1/pair`:

```json
{ "deviceId": "<phone id, 8–64 chars of [A-Za-z0-9-]>", "deviceName": "<≤ 64 chars>", "proof": "<64 lower-case hex>" }
```

where

```
proof = HMAC-SHA256(key = secret_bytes, message = "nexora-lan-pair-v1|" + deviceId + "|" + fp)
```

The message binds the proof to this phone and this certificate, so a relayed proof for another certificate fails.

5. A valid proof does **not** pair the phone by itself. The laptop answers `202` and the laptop user must confirm the request on screen:

```json
{ "requestId": "<id>", "status": "awaiting_confirmation" }
```

6. The phone polls `GET /lan/v1/pair/{requestId}`:
   - `202 { "status": "awaiting_confirmation" }`: keep polling.
   - `403 pairing_declined`: the laptop user declined. Stop.
   - `410 pairing_unavailable`: the request expired (120 seconds) or was already collected. Start again.
   - `200 { "status": "paired", "token", "deviceId", "name", "fingerprint" }`: confirmed. The token is handed over **once**; a second poll returns `410`.

The phone must also check that the `fingerprint` in the final response equals the `fp` from the QR code.

The token is stored by the phone in its encrypted store. The laptop stores only its SHA-256. A pending request never contains the token.

Errors: `401 unauthorized` (wrong proof), `410 pairing_unavailable` (expired, used, or no ticket), `429 pairing_locked`, `400` for malformed fields.

## Peer check

Every route, including pairing, refuses a connection whose source address is not a local address (loopback or private, as above) with `403 peer_not_local`. If the source address cannot be read, the request is refused. This is a second check beside the device token and the pinned certificate.

## Authentication of every other request

```
Authorization: Device <deviceId>:<token>
```

- Missing, malformed, unknown, revoked, or wrong-token requests receive `401 unauthorized` with no detail.
- A device can only see its own transfers and offers. Another device's ids return `404 not_found`, the same as an unknown id.
- Tokens are never placed in URLs, logs or error bodies.

## Limits

| Item | Limit |
|---|---|
| Chunk size | 8 MiB (8,388,608 bytes) |
| Files per transfer | 100 |
| File size | 4 GiB |
| Declared length | `Content-Length` is **required** on chunk upload (411 otherwise); oversized declared lengths are refused (413) before the body is read |

## Incoming transfers (phone to laptop)

1. `POST /lan/v1/transfers`

```json
{ "files": [ { "name": "photo.jpg", "size": 2500000, "sha256": "<64 lower-case hex>" } ] }
```

Response `202`: `{ "transferId": "...", "status": "awaiting_approval", "files": [ { "fileId": "...", "index": 0, "name": "photo.jpg", "size": 2500000 } ] }`.
The laptop sanitises the name with the shared filename policy (`docs/security/filename-policy.md`). Invalid names return `400 invalid_file_name`.

2. **The laptop user must approve the transfer.** Until then, chunk uploads return `403 awaiting_approval`. The phone polls `GET /lan/v1/transfers/{tid}` → `{ "transferId", "status" }` where `status` is `awaiting_approval`, `active`, `completed`, `cancelled` or `declined`. A request the laptop user does not answer within 5 minutes is declined. A declined transfer returns `400 transfer_declined` on upload.

   Then, for each file, ask where to continue: `GET /lan/v1/transfers/{tid}/files/{fid}/offset` → `{ "bytesReceived": N }`.

3. Send chunks in order: `PUT /lan/v1/transfers/{tid}/files/{fid}/chunks?offset=N` with `Content-Type: application/octet-stream`, a `Content-Length`, and the bytes.
   - `offset` must equal `bytesReceived`. Otherwise `409 offset_mismatch` with `{ "bytesReceived": M }`. Resend from M.
   - Response `200`: `{ "bytesReceived": N, "complete": bool }`.

4. When the last byte is stored the laptop hashes the whole file. On a match the file is moved into the inbox under a name no other file uses (`name (1).ext`, …) and the transfer completes when every file is saved. On a mismatch the partial data is deleted and the response is `422 checksum_mismatch`. Restart that file from offset 0.

5. Cancel: `POST /lan/v1/transfers/{tid}/cancel` (removes partial data).

Partial data lives under the laptop's app data folder, in a directory named by the generated transfer id. Its length is the durable offset, so the laptop resumes correctly after a restart.

## Outgoing offers (laptop to phone)

The laptop chooses files through its file picker. The phone never supplies a path.

- `GET /lan/v1/offers` → `{ "offers": [ { "offerId": "...", "files": [ { "fileId", "name", "size", "sha256" } ] } ] }`
- `GET /lan/v1/offers/{oid}/files/{fid}/content`
  - Without `Range`: `200` with the whole file.
  - With `Range: bytes=start-` or `bytes=start-end`: `206` with `Content-Range`. Suffix ranges and multiple ranges return `400`. A start past the end returns `416`.
- `POST /lan/v1/offers/{oid}/cancel`

The phone verifies the SHA-256 of the complete file after download and deletes or quarantines any mismatch.

Symbolic links, directories, and files over 4 GiB cannot be offered.

## Error body

```json
{ "error": "<code>" }
```

Codes include `unauthorized`, `not_found`, `offset_mismatch` (with `bytesReceived`), `chunk_too_large`, `length_required`, `range_not_satisfiable`, `checksum_mismatch`, `pairing_unavailable`, `pairing_locked`, `pairing_declined` (403), `awaiting_approval` (403), `transfer_declined` (400), `peer_not_local` (403), `not_listening` (503), `no_lan_address` (503), `invalid_file_name`, `invalid_sha256`, `transfer_not_active`, `storage_error`.

## Revocation

The laptop can revoke a device at any time. Its token stops working on the next request, and its active incoming transfers are cancelled and their partial data removed.

## Threat model

| Threat | Mitigation | Residual risk |
|---|---|---|
| Another device on the same Wi-Fi impersonates the laptop | Pinned certificate fingerprint from the QR | Someone who can read the QR code can pair. Keep QR codes private; they expire in 2 minutes |
| Eavesdropping on the Wi-Fi | TLS 1.2+ for everything | Traffic analysis reveals sizes and timing |
| Replayed or relayed pairing proof | Single-use ticket; proof bound to device id and fingerprint | — |
| Guessing the pairing secret | 256-bit secret; locked after 5 failures | — |
| Stolen device token | Per-device token; revocation on the laptop; stored hashed on the laptop | A stolen phone with an unlocked app can keep transferring until revoked |
| Path traversal or overwriting files | Shared name policy; generated storage paths; atomic claim of final names | — |
| Phone reads laptop files outside offers | Offers are created by the laptop only; ids are checked against the device | — |
| Corrupt or tampered file | SHA-256 on the whole file before a file becomes visible | — |
| Denial of service on the laptop | Chunk and file size caps; pairing lock | No general rate limiting on transfer routes yet |
| Credentials in logs | Tokens and secrets are not logged | Logging is not yet audited end to end |

## Known limitations

- Uploads are serialised through one lock. Several phones uploading at once wait for each other.
- Only single-range downloads are supported.
- Windows Firewall: the app does not add an inbound rule itself, because that needs administrator rights. If the rule is missing, the Local network screen shows the exact `netsh` command to run. The check is read-only.
- Every transfer still needs the laptop user to accept it, so a file cannot arrive unnoticed.
- Network-level isolation (guest networks, "AP isolation") blocks the connection; the app reports this only as "cannot reach", not as a specific cause.
- Not tested on physical hardware. See `docs/PHYSICAL_DEVICE_TESTING.md`.
