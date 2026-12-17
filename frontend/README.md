# NEXORA web frontend

Cloud-connected management interface for NEXORA. It is **not** a device controller: the browser cannot reach
Bluetooth, the local network or the filesystem. Pairing and local file transfer happen in the desktop and Android apps.

## Run

```bash
cp .env.example .env.local   # optional; defaults to http://localhost:4000/api/v1
npm install
npm run dev                  # http://localhost:3000 (the API's default CORS origin)
```

| Command | What it does |
| --- | --- |
| `npx tsc --noEmit` / `npm run typecheck` | TypeScript strict check |
| `npm run lint` | ESLint (Next.js core-web-vitals + TypeScript rules) |
| `npm run build` | Production build (`next build`) |
| `npm test` | Vitest unit tests (Zod schemas, API error mapping, client, formatting) |

`NEXT_PUBLIC_API_URL` is the only environment variable. It is a public address and is inlined into the bundle.
No secrets belong in client code. The API's own secrets stay on the backend.

## Authentication design

The API returns `accessToken` and `refreshToken` in JSON. Storing the refresh token in `localStorage` would let any
XSS read a 30-day credential, so this app splits the two tokens:

- **Refresh token**: held only in an **httpOnly, SameSite=Lax cookie** (`nexora_rt`) with `Path=/api/session`.
  Page JavaScript cannot read it, and it is sent only to this app's same-origin session routes
  (`/api/session/login|register|refresh|logout`). These Route Handlers call the API server-to-server and strip the
  refresh token from the response. `Secure` is set in production.
- **Access token** (15 min): kept **in memory only** (a module-level store in `src/lib/session/store.ts`). It is never
  written to storage or a cookie, so a reload or a new tab restores the session by calling `/api/session/refresh`.
- **Refresh is single-flight** (one request shared by concurrent callers), because refresh tokens are single-use and
  rotate. A 401 from the API triggers one refresh and one retry.
- **Origin check**: the session routes reject a request whose `Origin` header is another site. SameSite=Lax is a
  second layer.
- **Logout** revokes the token family on the API and clears the cookie.

Trade-off: the access token is lost on reload (by design), so every reload costs one refresh call.

## Route guard

The `(app)` layout renders a skeleton while the session is `loading`, and redirects to `/login?next=…` when it is
`anonymous`. The `next` value is limited to same-site relative paths. There is no server-side guard, because the
session lives in memory; a server check on the refresh cookie would be a possible addition.

## Pages and data sources

| Route | Data | State |
| --- | --- | --- |
| `/` | none (static copy) | Done |
| `/login`, `/register` | `POST /auth/login`, `/auth/register` via BFF | Done, Zod-validated |
| `/dashboard` | `GET /clients`, `GET /transfers` | Done. Transfers return 401 for browser sessions (see below) |
| `/devices` | `POST /pairing/tokens` (QR via `qrcode`), `GET /clients`, `DELETE /clients/:id` | Done |
| `/transfers`, `/transfers/[id]` | `GET /transfers`, `GET /transfers/:id` | UI done; the API refuses browser sessions with 401 |
| `/wearables` | `GET /devices`, `/devices/discovery`, `POST /devices`, `/devices/:id/telemetry/*`, `/sync` | Done. Every reading is labelled **simulated** |
| `/notifications` | `GET /notifications`, `PATCH /:id/read`, `POST /read-all` | Done |
| `/settings` | `GET /auth/me`, logout | Done |

### Known limit: transfers in the browser

The backend authorises `/transfers` only with a paired-client credential (`Authorization: Client <id>:<secret>`),
which only the desktop and Android apps hold. A browser session has a user JWT, so the API returns 401. The UI shows
that explicitly instead of an empty list. Listing transfers in the web app needs a backend change (a user-scoped
read endpoint). It is not invented here.

### Simulated data

The backend's device adapters generate telemetry from a deterministic simulation engine. Every wearable value, chart
and sync result in this app carries a "Simulated" label. No dashboard number is hardcoded.

## Shapes

`src/lib/api/types.ts` and `src/lib/api/schemas.ts` mirror `packages/shared-types` and `backend/src/modules`. They are
kept local so this package builds on its own. There was no `docs/api/contract.md` when this was written. If the API
shapes change, update both files.

## Not done

- End-to-end test suite committed to the repo. Smoke checks were run manually against a stub API (see the report).
- Realtime updates (the API exposes Socket.IO events, not wired here).
- Email verification and password-reset pages (the API endpoints exist).
- Admin pages and analytics beyond the simulated telemetry history.
