# Local Offline Mode (LAN transfer)

**Status: partly implemented.** The Windows LAN server (discovery, QR pairing with fingerprint pinning, token-authenticated chunked transfer with resume) is in `desktop/src-tauri/src/lan/`, with 49 loopback tests passing. The Android protocol client is in `mobile-android/app/src/main/java/com/nexora/mobile/lan/`, with 36 JVM tests passing. **Not done:** Android UI and foreground service for LAN transfer, desktop pairing screen, Windows Firewall rule, and any physical-device or real-network test. Wire format and known limitations are in `docs/LAN_PROTOCOL.md`; this file is the design rationale. Wi-Fi Direct is not implemented.

## Goal

A phone and a laptop on the same local network (or connected directly) pair and transfer files **without internet access and without any cloud service**. The backend must not be required for this path.

## Two transfer paths, clearly separated

| Path | Needs internet | Needs backend | Status |
|---|---|---|---|
| **Server-mediated transfer** (today) | yes | yes | implemented, tested in CI |
| **Local LAN transfer** (this design) | no | no | desktop server and Android protocol client implemented; device tests not run |

The apps must show which path a transfer uses. A server-mediated transfer must never be labelled as local.

## Architecture

```
Windows (Tauri/Rust)                          Android (Kotlin)
 ┌──────────────────────────┐   mDNS/NSD      ┌──────────────────────────┐
 │ LAN transfer server      │ ◄─────────────► │ NSD discovery           │
 │ HTTPS on TCP port (pinned│   same Wi-Fi    │ LAN transfer client      │
 │ self-signed certificate) │                 │ (OkHttp, pinned cert)    │
 │ device registry (local)  │   QR (offline)  │ credential store (Keystore)
 │ transfer store (disk)    │ ◄─────────────► │                          │
 └──────────────────────────┘                 └──────────────────────────┘
        optional BLE: discovery advert + small control messages only
        optional Wi-Fi Direct: direct link when no shared network (research)
```

## 1. Discovery

- **Windows** advertises `_nexora._tcp.local` (mDNS) with TXT fields: `v` (protocol version), `id` (random device id, not the account id), `name` (display name), `port`, `fp` (SHA-256 of the TLS certificate).
- **Android** browses `_nexora._tcp` with `NsdManager`, and only connects to a discovered device that is already paired (see section 2).
- Discovery reveals only the device id and name. It never reveals account data.
- Known limits: some routers block multicast, guest and "AP isolation" networks block device-to-device traffic, and VPNs can change routing. The UI must show "not found on this network" rather than a generic error.

## 2. Offline pairing

Pairing happens once, by scanning a QR code shown on the laptop. No server is involved.

1. The laptop generates a random 256-bit pairing secret, valid for 2 minutes and for one use.
2. The QR code contains: protocol version, the laptop's device id, its LAN addresses and port, its certificate fingerprint, and the pairing secret.
3. The phone connects to the laptop over TLS and checks that the certificate fingerprint matches the QR. If it does not match, pairing stops.
4. The phone proves knowledge of the secret with an HMAC over both device ids and a fresh nonce. The secret is never sent in clear text after the QR scan.
5. The laptop issues the phone a long-lived device key. The phone stores it in the Android Keystore (EncryptedSharedPreferences, as today). The laptop stores its side in Windows Credential Manager.
6. Both sides can revoke a device. A revoked key is refused on the next request.

Pairing attempts are rate-limited (for example, 5 failures per minute per source address).

## 3. Authentication and transport

- All LAN traffic uses **TLS 1.2 or later**, with the laptop's self-signed certificate **pinned** by fingerprint. Certificate validation against public CAs is not used, because the LAN has no CA.
- Every request carries the device key. The laptop rejects requests without a valid, non-revoked key.
- Transfers are authorized per device: a phone can only see transfers it sent or was sent.

## 4. Transfer protocol

This reuses the offset semantics of the server protocol (`docs/api/contract.md`), so the state rules are the same:

1. Sender creates a transfer with file names, sizes and SHA-256 hashes. The laptop accepts or rejects it.
2. Sender asks for the receiver's offset for each file and uploads from that offset.
3. Chunks are at most 8 MiB. Each chunk's offset must equal the receiver's stored byte count, otherwise the receiver answers with its current offset (409).
4. The receiver appends to a `.part` file and, when the last byte arrives, computes SHA-256 over the whole file and compares it with the declared hash. A mismatch marks the file failed and keeps the `.part` for inspection.
5. A verified file is promoted to its final name. The file name is checked against `docs/security/filename-policy.md`.

Downloads (laptop → phone) use the same chunk and range rules.

## 5. Interruption and recovery

- Both sides persist transfer state and file offsets to disk, so a restart or a dropped Wi-Fi link resumes from the last durable offset.
- The sender retries 408, 429, 5xx and 409 with backoff, then re-reads the receiver's offset before continuing.
- A transfer that cannot resume stays in a visible failed state with its reason. Nothing is marked complete without a checksum match.

## 6. Bluetooth Low Energy

BLE is for **discovery and small control messages only**: the laptop advertises a short id so the phone can prompt for pairing, and the phone can send a "start LAN transfer" control message. BLE must not carry file data. Its throughput is too low for large files and it is not the default transport. Whether a Windows laptop can act as a BLE peripheral depends on the hardware and driver, so this is treated as research.

## 7. Wi-Fi Direct

Wi-Fi Direct gives a direct link when no shared network exists. Android supports it through `WifiP2pManager`. Windows support is hardware- and driver-dependent and must be tested on the target laptop before it is promised. It is research, not a commitment.

## 8. Security model

| Threat | Mitigation |
|---|---|
| Rogue device on the LAN impersonates the laptop | Certificate pinned to the fingerprint shown in the QR |
| Eavesdropping on the LAN | TLS for every request |
| Replay of a pairing secret | Single use, 2-minute lifetime, HMAC over a fresh nonce |
| Stolen device key | Revocation on the laptop; keys in Keystore / Credential Manager |
| Path traversal via file names | Shared filename policy, storage paths from generated ids |
| Corrupted or altered file | SHA-256 over the whole file before promotion |
| Brute-forcing pairing | Rate limit and single-use secret |

The LAN server must not accept traffic from the internet. **Design intent:** bind to private-network interfaces only and have the desktop app prompt for the firewall rule. **Current implementation:** the server binds only to loopback and private-network addresses (never `0.0.0.0`), re-checks interfaces every 10 seconds, and refuses non-local peers. Every request needs a device token, pairing needs confirmation on the laptop, and every transfer needs approval there. The Windows Firewall rule is not added automatically; the app shows the command. See `docs/LAN_PROTOCOL.md`.

## 9. Known limits

- Same network required, unless Wi-Fi Direct is used.
- Enterprise, guest and isolated networks may block traffic.
- Android throttles background network work; transfers use a foreground service with a visible notification.
- The laptop must be awake and the app running to receive.
- No support for Android versions before minSdk 26 (the current app minimum).

## Verification plan (not yet run)

1. Loopback tests in Rust and Kotlin: pairing, pinning mismatch, replay refusal, offset conflicts, checksum mismatch, resume.
2. Two-device test on one Wi-Fi network: pair, send a small file both ways, interrupt the Wi-Fi, resume, verify SHA-256.
3. 1 GB both ways, with the laptop asleep and awake.
4. Airplane mode with Wi-Fi on and no internet route: the transfer must still succeed.

Only the results of these steps may be reported as "verified". Until then, LAN transfer is **not implemented**.
