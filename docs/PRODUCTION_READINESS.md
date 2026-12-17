# Production Readiness

NEXORA is **not production-ready**. This gate lists each requirement with a status for each of these categories:

- **Implemented**: code exists.
- **Built**: the artifact compiles or bundles.
- **Automated-test verified**: a test ran and passed.
- **Browser verified**: exercised in a real browser.
- **Physical-device verified**: exercised on real hardware.
- **Production deployed**: running on hosted infrastructure.

`—` means not applicable; `no` means not done.

| Requirement | Implemented | Built | Automated-test verified | Browser verified | Physical-device verified | Production deployed |
|---|---|---|---|---|---|---|
| Backend API (auth, devices, transfers, notifications) | yes | yes | yes (CI) | — | — | no |
| Website (landing, auth, dashboard, transfers, settings) | yes | yes | partial (42 unit tests; no E2E in CI) | partial (login, transfers list/detail, headless) | — | no |
| Wearable studio | yes, simulated data | yes | partial | no | — | no |
| Windows desktop (login, pairing, upload, download) | yes | Rust compiles; Tauri bundle **not built** | Rust 16 + UI 23 | — | no | no |
| Windows installer (MSI or NSIS) | configured | **no** | no | — | no | no |
| Android app (login, QR pairing, transfers) | yes | debug APK built (CI) | JVM 29 | — | no | no |
| Android release APK or AAB | no | **no** | no | — | no | no |
| Transfer integrity (SHA-256) | yes | — | yes (backend e2e, Rust, Android) | — | no | — |
| Resume after interruption | yes (server protocol) | — | partial (409 path, pause/resume) | — | no | — |
| Offline LAN transfer | **no** | no | no | — | no | — |
| Wi-Fi Direct / BLE | no | no | no | — | no | — |
| Notification mirroring | stub only | no | no | — | no | — |
| Realtime transfer events | no | — | no | — | — | — |
| Security review (external) | no | — | internal checks only | — | — | — |
| Backups and recovery | **no** | — | — | — | — | — |
| Monitoring and log shipping | no (logs to stdout only) | — | — | — | — | — |
| Production database | no | — | — | — | — | — |
| Production hosting | no | — | — | — | — | no |

## Blocking items before any production claim

1. Physical-device pairing and two-way transfer, including 1 GB, with recorded results.
2. Offline LAN transfer implemented and verified without internet (`docs/LOCAL_OFFLINE_MODE.md`).
3. Windows installer built, installed, launched, signed in, and uninstalled on a clean Windows machine.
4. Android release build signed with a keystore kept out of Git, and an install-and-upgrade test.
5. Production database with tested backups and a documented restore.
6. Production secrets in the hosting provider's store; no secrets in repository or logs.
7. Decision on Argon2 versus bcryptjs, recorded in `docs/SECURITY.md`.
8. Realtime transfer events, or removal of the claim from the spec.
9. Browser end-to-end suite in CI, covering register, login, pairing, transfers.
10. An external security review or a documented internal review with findings closed.
11. Monitoring, error alerting, and a rollback procedure (`docs/DEPLOYMENT.md`).

## Explicitly out of scope for this readiness

- Play Store or Microsoft Store publication (requires explicit approval).
- Wearable hardware, earbud and audio integrations.
- Notification mirroring and call features.
