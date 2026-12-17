# Changelog

All notable changes are recorded here. The project has no tagged release yet.

## Unreleased

### Added
- Backend CI pipeline (`.github/workflows/ci.yml`) covering backend, website, desktop UI and Rust, Android, shared types, and an advisory dependency audit.
- `CONTRIBUTING.md` with the branch model and pull request evidence rules.
- Shared filename policy with cross-language test vectors (`docs/security/filename-policy.md`).
- User-scoped transfer routes at `/me/transfers`.
- Documentation: architecture, API, testing, security, local offline mode (planned), device compatibility, production readiness, release checklist, deployment.

### Fixed
- Website transfer list returned 401 for signed-in users; the transfer routes accepted only device credentials.
- Desktop file-name handling accepted `C:evil.exe` and parsed `bytes */total` as a valid Content-Range.
- Backend CI failed because the shared-types package was not built first.

### Known limitations
- Offline LAN transfer is not implemented.
- Notification mirroring on Android is a stub.
- Wearable telemetry is simulated.
