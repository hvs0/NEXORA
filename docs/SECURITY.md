# NEXORA Security

This document describes what the code does today, and where it falls short of the product requirements. Each control names its source file so it can be checked.

## Summary

| Area | Current behaviour | Source | Gap |
|---|---|---|---|
| Password hashing | bcryptjs, cost set by `BCRYPT_ROUNDS` | `backend/src/modules/auth/auth.service.ts` | **Argon2 was requested; not implemented.** Dummy hash used on unknown emails to equalize timing |
| User sessions | JWT access token (HS256, 15 min) + rotating refresh token (30 days) | `auth/`, `config/env.ts` | Refresh rotation is implemented; token-family revocation covered by logout |
| Device credentials | Random client secret, stored as SHA-256 hash, shown once, revocable | `clients/client-auth.ts`, `pairing/pairing.service.ts` | Credential expiry not implemented |
| Pairing | Single-use token, 5-minute TTL, hashed at rest, rate-limited (10/min) | `pairing/` | Token-expiry path is **untested** |
| Authorization | Users see only their own transfers and devices; cross-user ids return 404 | `transfers/me-transfers.controller.ts`, `transfers.service.ts` | Not tested for every module |
| Route guards | Global `JwtAuthGuard`; `@Public()` opt-out; `ClientAuthGuard` for device routes | `app.module.ts`, `client-auth.ts` | — |
| Rate limiting | Global throttler 300 req/min per client; stricter on auth routes; disabled only when `RATE_LIMIT_ENABLED=false` | `app.module.ts`, `auth.controller.ts` | Limits tested in e2e only with the flag off |
| HTTP headers | Helmet applied to all routes | `app.module.ts` | — |
| CORS | Allow-list from `CORS_ORIGINS` | `main.ts` | Default allows `localhost:3000` only |
| Input validation | Global `ValidationPipe` with whitelist and forbid-non-whitelisted | `main.ts` | — |
| Errors | `AllExceptionsFilter` maps errors to a standard body | `common/filters/` | — |
| Filenames | Shared policy; storage paths from UUIDs | `docs/security/filename-policy.md`, `safe-file-name.ts` | — |
| Upload limits | 8 MiB per chunk; 4 GiB per file default; 100 files default | `transfers/transfers.controller.ts`, `config/env.ts` | Limits tested for chunks (413) only |
| Audit log | Login success/failure, registration, pairing, device and transfer actions | `audit-logs/`, `auth.service.ts` | Not reviewed for completeness |
| Website session | Refresh token in httpOnly cookie scoped to `/api/session`; access token in memory | `frontend/src/lib/session/` | Cookie `secure`/`sameSite` flags not verified in this audit |
| Desktop secrets | Windows Credential Manager (`keyring`) | `desktop/src-tauri/src/secrets.rs` | Not exercised in a running desktop window |
| Android secrets | `EncryptedSharedPreferences` with a Keystore master key | `mobile-android/.../data/SecureStore.kt` | Not exercised on a device |
| Secrets in Git | `.env`, keystores, `local.properties` ignored; scan of all tracked files found no credentials | `.gitignore` | Re-scan before each release |

## Authentication

- **Users:** `POST /auth/login` returns an access token in the body and sets a refresh token. `POST /auth/refresh` rotates it. `POST /auth/logout` revokes it. Failed logins are audited, and unknown emails run a dummy hash so response timing does not reveal account existence.
- **Devices:** A client credential is `clientId:secret`. The backend stores only a SHA-256 of the secret. Revoking a device cancels its active transfers.

## Authorization

- Routes are protected by default. Only routes marked `@Public()` skip the user guard.
- User tokens are rejected on device routes, and device credentials are rejected on user routes. Both are covered by e2e tests.
- Object access checks the owner id in the service layer, and a foreign id is reported as "not found" rather than "forbidden", so ids cannot be probed.

## Transport and browser

- Helmet sets standard security headers on every route.
- CORS is an explicit allow-list. It must list the production website origin before deployment.
- The refresh token never reaches page scripts.

## Known gaps (do not treat as complete)

1. **Argon2 is not used.** The requirement asked for Argon2. bcryptjs is a reasonable password hash, but the requirement is unmet and must be decided explicitly.
2. **No CSRF protection review for cookie routes.** The `/api/session/*` routes change state using a cookie. Their origin checks have not been audited.
3. **No dependency vulnerability gate.** The CI audit job is advisory and always passes.
4. **Pairing and transfer edge cases are untested** (token expiry, stale sweep, suffix range requests). See `docs/TESTING.md`.
5. **No penetration test or external security review.**
6. **Local development database URL in tests.** `backend/test/e2e` and `docs/PROJECT_STATUS.md` contain the local `nexora:nexora` development credentials for `127.0.0.1`. They do not grant access to anything outside a developer's machine, but they should be replaced with environment variables before any shared use.
7. **Windows machine variable.** A user-level `DATABASE_URL` on the developer's Windows account points at a remote database. The backend's `db-run` wrapper blocks non-local hosts for NEXORA commands, but the variable should be removed by its owner.

## Secrets handling rules

- Never commit `.env`, keystores, `local.properties`, tokens or database URLs with real credentials.
- Test databases must be named `nexora_test*` on `localhost`. The e2e suite refuses other targets.
- Production secrets belong in the hosting provider's secret store and GitHub Actions secrets, never in the repository.
- Rotate any credential that appears in a log, chat, or commit.
