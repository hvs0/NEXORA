# Desktop credential acquisition and refresh

Status: implemented in `desktop/`. Verified by the desktop's Vitest suite and Rust unit tests. **Not verified** end to end against a running backend with a real desktop session, and not on hardware.

The Windows app holds two different credentials. They are stored separately and never reach the web view.

| Credential | Purpose | Lifetime | Where it lives |
|---|---|---|---|
| User session (access + refresh token) | Lets the signed-in user create pairing tokens and read their clients | Access 15 min; refresh rotates on each use | Access token: memory only (`desktop/src/auth/AuthContext.tsx`). Refresh token: Windows Credential Manager, through `desktop/src-tauri/src/secrets.rs` |
| Client credential `<clientId>:<secret>` | Authenticates this PC for `/transfers/*` | Until revoked (`DELETE /clients/{id}`) | Windows Credential Manager, entry `client-credential` |

## 1. Acquiring the client credential (first pairing of this PC)

1. The user signs in on the desktop. The access token is kept in memory; the refresh token is written to Credential Manager.
2. The pairing screen calls `POST /pairing/tokens` with the user JWT. The server returns a single-use token (default TTL 300 s) and a QR payload `{"v":1,"app":"nexora","token":"…"}`.
3. The desktop calls its own Rust command `client_register_this_pc(token, name)` (`desktop/src-tauri/src/lib.rs`), which posts `POST /pairing/complete` with `{ token, name, platform: "WINDOWS" }`. This needs no user JWT; the token is the proof.
4. The server returns `{ clientId, credential }` once. The Rust side checks the format (`<36-char uuid>:<20–128 url-safe chars>`) and stores the whole string in Credential Manager. The webview receives only `{ clientId }`.

Steps 2–4 are performed by the same PC, so the QR code is for other devices (the phone) to scan. The desktop registers itself without showing the QR code. Whether a second device can scan the same token is **untested**.

Rate limit: `POST /pairing/complete` allows 10 requests per minute per IP.

## 2. Using the credential

Every transfer request from the desktop is built in Rust (`desktop/src-tauri/src/api.rs`) and sends `Authorization: Client <clientId>:<secret>`. The credential is read from Credential Manager inside Rust for each request. It is never serialised to the web view, to logs, or to disk.

## 3. Refreshing the user session

- The access token expires after 15 minutes. On a 401 from a user endpoint, `AuthContext` calls `POST /auth/refresh` once with the refresh token from Credential Manager. Concurrent 401s share one refresh (`refreshing` promise).
- The server rotates the refresh token. The new one replaces the stored value via `session_store_refresh`.
- If refresh fails, the session is cleared locally and the user must sign in again.
- Sign-out calls `POST /auth/logout` and clears the stored refresh token.

The client credential does **not** rotate and does not depend on the user session. Signing out of the desktop does not revoke the PC's transfer access, which is why revocation is a separate action (`Devices` → revoke, `DELETE /clients/{id}`). Revocation cancels any active transfers for that client. This is verified by the backend e2e suite.

## 4. Removing this PC

- **Revoke** on the server (from any signed-in client of the same user): disables the credential immediately.
- **Forget locally**: the desktop clears `client-credential` from Credential Manager. This does not revoke the server-side client.

## Known limits

- The credential is a long-lived bearer secret. Anyone with access to the Windows account can read it from Credential Manager. Treat it like a password.
- No device-binding or key pair: the secret is not tied to hardware.
- If the user revokes the PC on the server and the desktop still holds the old credential, transfers fail with 401 until the user pairs again.
- Credential Manager access depends on the Windows user profile. Moving the app to another account requires pairing again.
