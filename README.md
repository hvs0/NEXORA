# NEXORA

NEXORA is a cross-device ecosystem. It has four parts that work together:

- a **backend API** (NestJS, Prisma, PostgreSQL, Socket.IO),
- a **website** (Next.js) for accounts, devices, transfers and notifications,
- a **Windows desktop app** (Tauri 2, React and Rust) that pairs with phones and sends and receives files,
- an **Android app** (Kotlin and Jetpack Compose) that does the same from the phone.

Files can move in two ways: through the NEXORA server, or directly over the local Wi-Fi between a phone and a laptop without the internet.

**Status: development.** Server-mediated file transfer is implemented and covered by automated tests. Local network (LAN) transfer is implemented and covered by unit and loopback tests, but **it has not been tested between a physical phone and a physical laptop**. Nothing is deployed to production. See [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md) for the detailed, dated status.

> **Keep this file current.** Any change to a feature, screen, setup step or screenshot must update this README in the same pull request. See [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md) for what works, what is tested, and what is not.

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Architecture](#architecture)
- [Backend API](#backend-api)
- [Website](#website)
- [Windows desktop app](#windows-desktop-app)
- [Android app](#android-app)
- [Pairing](#pairing)
- [Local network transfer](#local-network-transfer)
- [Device Hub, Samsung, Fitbit and Garmin](#device-hub-samsung-fitbit-and-garmin)
- [Repository layout](#repository-layout)
- [Requirements](#requirements)
- [Setup](#setup)
- [Tests](#tests)
- [Documentation](#documentation)
- [Not yet verified](#not-yet-verified)
- [License](#license)

## Features

| Area | What it does | State |
|---|---|---|
| Accounts | Register, sign in, refresh tokens, log out, email verification, password reset. JWT access tokens and rotating refresh tokens, bcrypt password hashes | Implemented; unit and e2e tests |
| Devices | Register and list devices, rename, delete, device status, capabilities, connect, disconnect and sync | Implemented |
| Telemetry | Per-device telemetry (`/devices/:id/telemetry`) | Implemented. Values come from a deterministic **simulator** and are labelled SIMULATED. No hardware is read |
| Transfers (server) | Chunked upload and download of files between paired devices through the NEXORA server, with SHA-256 verification, resume and range downloads | Implemented; e2e tests (pairing, transfers, user isolation) |
| Notifications | List, mark one or all as read (website) | Implemented |
| Realtime | Socket.IO namespace `/realtime` with per-user rooms, for device, notification and telemetry events | Implemented. **Transfer progress events are not emitted yet** |
| Pairing with the server | Pair a phone or laptop to your account with a single-use pairing token shown as a QR code | Implemented; e2e tests. Physical-device test not done |
| Local network (LAN) | Phone ↔ laptop pairing and file transfer over Wi-Fi with no internet. HTTPS with a pinned certificate, a QR code or typed code to pair, and laptop approval for every pairing and every incoming transfer | Implemented; Rust and JVM tests on loopback and fakes. **Not tested on a physical phone and laptop** |
| Pairing by code | On the phone, scan the LAN QR code, or paste the same code text when the camera cannot be used | Implemented (LAN pairing) |
| Windows desktop | Login, pairing, file upload and download, transfer list, paired devices, local network screen, settings | Implemented. Not verified in the running Tauri window (see [Not yet verified](#not-yet-verified)) |
| Android app | Sign in, server pairing by QR, chunked send and receive with resume and SHA-256, history, LAN nearby laptops | Implemented. Gradle results verified by CI; not installed and tested on a device |
| Device Hub (Android) | Device model, compatibility registry and adapter interface | **Phase 1 only.** No real Bluetooth or wearable connections. No hardware adapter registered |
| Samsung Health | Feasibility study and adapter design | **Design only.** No code, no SDK, no dependency added |
| Fitbit, Garmin | Vendor research | **On hold.** No accounts or applications created |
| Notification mirroring (Android) | Captures notifications in memory | **Stub.** Nothing is uploaded, stored or sent to Windows |

The status of each item, with the evidence, is in [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md).

## Screenshots

Captured on the development machine. They are not from a physical-device LAN test.

| Android sign-in | Android Share (not paired) | Android file picker | Windows desktop, paired devices |
|---|---|---|---|
| ![Android sign-in form](docs/screenshots/android-signin-form.png) | ![Android Share screen, not yet paired](docs/screenshots/android-share-signed-in.png) | ![Android system file picker, empty](docs/screenshots/android-nearby-empty.png) | ![Desktop paired devices](docs/screenshots/desktop-paired-devices.png) |

Notes on the captions:

- **Android sign-in:** taken while the server address was still being set, so the server field is empty and a loading indicator is showing.
- **Android Share:** the phone is signed in but has no paired laptop yet, so the Share screen says to pair first.
- **Android file picker:** this image is Android's system file picker (Recent files, no items), not the NEXORA Nearby tab. A capture of the Nearby tab is still needed.
- **Desktop:** the Paired devices page of the Windows app, showing the phone and this PC.

## Architecture

```
 website (Next.js) ──┐                       ┌── Windows desktop (Tauri)
                     │ HTTPS /api/v1          │   ├─ server API (Bearer / Client auth)
                     ├──────────► backend ◄───┤   └─ Local network server (HTTPS :47823)
 Android (Compose) ──┘  NestJS + Prisma       │
   ├─ server API                 PostgreSQL   │
   └─ LAN client ──────── Wi-Fi, no internet ─┘
```

- The **server** holds accounts, devices, paired clients, transfer sessions and telemetry. Files sent through the server are stored by the backend.
- The **LAN** path never contacts the backend or the internet. Its protocol is described in [docs/LAN_PROTOCOL.md](docs/LAN_PROTOCOL.md).
- More detail is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Backend API

The backend is in `backend/`. Routes are under the global prefix **`/api/v1`**. `/healthz` and `/readyz` sit outside the prefix.

| Group | Routes (under `/api/v1`) | Caller |
|---|---|---|
| Auth | `/auth/register`, `/login`, `/refresh`, `/logout`, `/verify-email`, `/resend-verification`, `/forgot-password`, `/reset-password`, `GET /auth/me` | Website |
| Pairing | `POST /pairing/tokens` (create), `POST /pairing/complete` (redeem), `GET /clients`, `DELETE /clients/:id` (revoke) | Website creates, device redeems |
| Devices | `GET/POST /devices`, `GET/PATCH/DELETE /devices/:id`, `GET /devices/discovery`, `GET /devices/compare`, `/:id/status`, `/:id/capabilities`, `/:id/connect`, `/:id/disconnect`, `/:id/sync` | Website |
| Telemetry | `POST/GET /devices/:id/telemetry`, `/latest`, `/history` | Website |
| Transfers | `POST /transfers`, `GET /transfers`, `GET /transfers/:id`, `/:id/connect`, `/:id/pause`, `/:id/resume`, `/:id/cancel`, `GET /:id/files/:fileId/offset`, `PUT /:id/files/:fileId/chunks`, `GET /:id/files/:fileId/content` | Desktop and Android (device credential) |
| My transfers | `GET /me/transfers`, `GET /me/transfers/:id` | Website (user token) |
| Notifications | `GET /notifications`, `PATCH /notifications/:id/read`, `POST /notifications/read-all` | Website |
| Health | `GET /healthz`, `GET /readyz` | Operators |

Swagger UI is served at **`/api/docs`** and the OpenAPI document at `/api/docs-json`. The full route list and schemas are in [docs/api/contract.md](docs/api/contract.md); [docs/API.md](docs/API.md) explains how to use them.

**Two kinds of credential, not interchangeable:**

- Signed-in users (website): `Authorization: Bearer <accessToken>`.
- Paired devices (desktop, Android): `Authorization: Client <clientId>:<secret>`. The secret is shown once, when the device is paired.

**Transfer upload** (server-mediated): create the transfer with file names, sizes and SHA-256 values; connect; ask the server for each file's stored offset; send chunks of at most 8 MiB with `Content-Length`; the server checks the SHA-256 after the last byte. A mismatch marks the file as failed. Downloads support a single `Range: bytes=start-end` header.

**Other backend facts:**

- Global rate limit: 300 requests per minute per IP (`RATE_LIMIT_ENABLED` can turn it off, and the e2e suite does).
- Helmet security headers, CORS from `CORS_ORIGINS`, input validation with `whitelist` and `forbidNonWhitelisted`.
- Audit log and notification modules are present (`backend/src/modules/audit-logs`, `notifications`).
- Email: if `RESEND_API_KEY` is empty, emails are written to the server log instead of being sent.

## Website

The website is in `frontend/` (Next.js 16, React 19, TanStack Query, Vitest tests). Pages:

| Page | Route | Notes |
|---|---|---|
| Landing | `/` | |
| Sign in | `/login` | |
| Register | `/register` | |
| Dashboard | `/dashboard` | |
| Devices | `/devices` | |
| Transfers | `/transfers`, `/transfers/[id]` | List and detail |
| Wearables | `/wearables` | **Simulated** data only, labelled as such |
| Notifications | `/notifications` | |
| Settings | `/settings` | |

The dashboard, devices and wearables pages are inside the signed-in area. The website does not show offline state yet.

## Windows desktop app

The desktop app is in `desktop/`: React UI in `desktop/src`, Rust core in `desktop/src-tauri/src`. Its product name is NEXORA and its identifier is `app.nexora.desktop`.

Sections in the sidebar (`desktop/src/components/Shell.tsx`):

| Section | What it does |
|---|---|
| **Pair a phone** | Creates a single-use server pairing code (QR) that the NEXORA app on a phone scans to join your account |
| **Paired devices** | Lists paired phones and PCs; revoking a device cancels its active transfers |
| **Transfers** | Sends and receives files through the NEXORA server; every file is checked with SHA-256 |
| **Local network** | Starts the LAN service, shows the LAN pairing QR code and typed code, lists approvals and incoming transfers, sends files to a paired phone, and shows a read-only firewall check |
| **Settings** | API address, start with Windows (minimised to tray), removing this PC's stored credential |

The desktop stores its credential in Windows Credential Manager (see [docs/security/desktop-credentials.md](docs/security/desktop-credentials.md)).

The installer is not built yet. The project is configured for Tauri bundling (`npm run tauri:build`), but no installer has been built or tested.

## Android app

The Android app is in `mobile-android/` (package `com.nexora.mobile`, minSdk 26, targetSdk 35, JVM 17). It has six tabs, defined in `ui/AppRoot.kt`:

| Tab | What it does |
|---|---|
| **Share** | Choose files and a paired laptop, then send. Shows "not paired yet" until a laptop is paired |
| **Receive** | Files the laptop sent to this phone; downloads go to `Downloads/NEXORA` |
| **History** | Transfers this phone sent or received |
| **Pair** | Pairs the phone with your NEXORA account by scanning the QR code from the desktop app. Can be forgotten or re-paired |
| **Nearby** | Laptops on the same Wi-Fi that this phone is paired with (LAN). Send files, receive files, forget a laptop. Also pairs a new laptop by QR or typed code |
| **Settings** | API base URL, sign-out, and the notification-mirroring controls (a stub: captured notifications stay in memory and are not sent anywhere) |

Sign-in is the first screen when there is no session. The emulator's default server address is `http://10.0.2.2:4000/api/v1` (the host machine from inside the emulator).

Android implements a chunked send and receive engine with resume, SHA-256 checks before a file is complete, SAF file picking, MediaStore downloads, a foreground transfer service, and a job list with pause, resume and cancel. These are described in [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md). They have not been run on a device.

## Pairing

NEXORA has two separate pairings. They do different things.

**1. Account pairing (through the server).** Links a phone or PC to your NEXORA account.

1. In the desktop app, open **Pair a phone** and create a pairing code.
2. On the phone, open **Pair** and scan the QR code.
3. The device is listed under **Paired devices** on the desktop. Revoke it there at any time.

Pairing tokens are single-use, and completion is throttled (10 per minute). This flow is covered by e2e tests.

**2. Local network pairing (offline, LAN).** Lets a phone send files to a laptop over Wi-Fi without the internet.

1. On the laptop, open **Local network** and click **Start service**. The service listens only on private addresses.
2. In the same screen, under **Pair a phone**, click **Show pairing code**. A QR code appears. Under **Can't scan?** the same code is shown as text.
3. On the phone, open **Nearby** and either:
   - tap **Scan pairing code** and scan the QR code, or
   - paste the code text into **Pairing code text** and tap **Use typed code**.
4. Check that the fingerprint on the phone matches the laptop, then tap **Confirm pairing** on the phone.
5. Approve the pairing on the laptop. The paired laptop then appears under **Paired laptops** on the phone.

Rules that apply:

- A pairing code is valid for **120 seconds** and works **once**. After 5 wrong proofs the laptop locks pairing.
- The code contains a 256-bit one-time secret. Anyone who can read the code while it is valid can pair, so keep the QR code private.
- The phone pins the laptop's certificate fingerprint from the code. A mismatch stops the connection.
- Phones and laptops must be on the same network. Windows Firewall must allow port **47823** on the private network. The app does not add this rule itself (that needs administrator rights). The Local network screen shows the `netsh` command to run.

Details: [docs/LAN_PROTOCOL.md](docs/LAN_PROTOCOL.md).

## Local network transfer

Implemented on the laptop (`desktop/src-tauri/src/lan/`) and on the phone (`mobile-android/app/src/main/java/com/nexora/mobile/lan/`). Summary of the protocol v1:

- **Transport:** HTTPS on TCP port **47823**, base path `/lan/v1`, self-signed certificate created on the laptop. The phone pins its SHA-256 fingerprint. The laptop binds only to loopback and private IPv4 ranges (`10/8`, `172.16/12`, `192.168/16`, link-local `169.254/16`), never to `0.0.0.0` or public addresses. It re-checks its interfaces every 10 seconds.
- **Discovery:** mDNS service `_nexora-lan._tcp.local.`. Discovery only shows a candidate; trust comes from pairing.
- **Phone to laptop:** the phone announces its files; **the laptop user approves each transfer** (requests not answered within 5 minutes are declined). Chunks are 8 MiB at most, uploads resume from the stored offset, and the laptop checks the whole-file SHA-256 before a file is moved into the inbox.
- **Laptop to phone:** the laptop picks the files. The phone never supplies a path. Downloads support a single byte range; the phone checks the SHA-256 of the whole file.
- **Limits:** 100 files per transfer, 4 GiB per file.
- **Revocation:** the laptop can revoke a phone at any time. Its token stops working and its partial data is removed.

Known limitations (from [docs/LAN_PROTOCOL.md](docs/LAN_PROTOCOL.md)):

- Uploads are serialised through one lock, so several phones uploading at once wait for each other.
- Only single-range downloads are supported.
- Guest networks and "AP isolation" block the connection. The app reports only "cannot reach".
- Wi-Fi Direct and BLE are not implemented.

## Device Hub, Samsung, Fitbit and Garmin

These are **not** working device integrations. What exists:

- **Device Hub, Phase 1 (Android, `devicehub/`):** device model, a compatibility registry (SUPPORTED / PARTIAL / UNSUPPORTED with test levels), an adapter interface and a hub that isolates adapter errors. Covered by unit tests with fakes. **No hardware adapter is registered.** Bluetooth classic, BLE, GATT, audio profiles, Health Connect and Windows Bluetooth are not implemented.
- **Samsung Health:** feasibility study and adapter design in [docs/VENDOR_API_COMPARISON.md](docs/VENDOR_API_COMPARISON.md). **Design only.** No SDK file, no dependency, no code. It needs the SDK file, a licence review and physical hardware, none of which is available yet. Nothing is tested on hardware.
- **Fitbit and Garmin:** **on hold.** Research notes only; no accounts, applications or integrations. The project's research notes say the legacy Fitbit Web API was turned off on 2 November 2026, so any Fitbit work would have to use the Google Health API. This is recorded from the vendor research and has not been independently checked.

## Repository layout

| Path | What it is |
|---|---|
| `backend/` | NestJS API, Prisma schema and migrations, unit and end-to-end tests, `scripts/db-run.cjs` (local-database guard) |
| `frontend/` | Next.js website |
| `desktop/` | Tauri 2 Windows app: React UI in `src/`, Rust core in `src-tauri/` |
| `mobile-android/` | Kotlin and Jetpack Compose app (Gradle) |
| `packages/shared-types/` | Shared TypeScript types, built before the backend |
| `docs/` | Architecture, API, LAN protocol, testing, security, status and planning documents |
| `docs/screenshots/` | Screenshots used in this README |
| `images/` | Design reference images (not used by the code) |
| `.github/workflows/` | CI pipeline (`ci.yml`) |

## Requirements

- **Node.js 22** (CI uses 22; the website requires 20.9 or newer) and npm.
- **PostgreSQL 16**, a local instance for development. Never point development at a remote database.
- **Rust stable** with the MSVC toolchain on Windows, for the desktop core.
- **JDK 17** and the **Android SDK** for the Android app.

## Setup

```bash
git clone https://github.com/hvs0/NEXORA.git
cd NEXORA
git switch develop
npm ci                       # root workspaces: backend and shared types
npm run build:types          # builds packages/shared-types
```

The website and desktop have their own lockfiles:

```bash
npm ci --prefix frontend
npm ci --prefix desktop
```

### Backend

1. Create a local PostgreSQL database for development, and a separate database for tests.
2. Copy `.env.example` (at the repository root) to `backend/.env`. Set `DATABASE_URL` to a **localhost** address. Set `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` to random values, for example `openssl rand -base64 48`. Do not commit `backend/.env`.
3. Build, generate the Prisma client, apply migrations and start:

```bash
cd backend
npm run build                # nest build, output in dist/
npm run prisma:generate
npm run prisma:deploy        # applies migrations to the database in backend/.env
npm run start                # node scripts/db-run.cjs node dist/main.js
```

- The API listens on `http://localhost:4000/api/v1` (`PORT` in `.env`). Swagger UI is at `http://localhost:4000/api/docs`.
- `npm run start` and the `prisma:*` scripts run through `scripts/db-run.cjs`. It reads `DATABASE_URL` from `backend/.env`, ignores any `DATABASE_URL` in the shell, and refuses any host other than `localhost`, `127.0.0.1` or `::1`.
- For development with auto-reload, use `npm run start:dev`. Migrations during development: `npm run prisma:migrate`.

### Website

```bash
cd frontend
cp .env.example .env.local   # NEXT_PUBLIC_API_URL=http://localhost:4000/api/v1
npm run dev                  # http://localhost:3000
```

Set `CORS_ORIGINS=http://localhost:3000` in `backend/.env`. The backend's default allows only that origin.

### Windows desktop

```bash
cd desktop
npm run dev                  # the React UI only, in a browser (Vite)
npm run tauri dev            # the full app; needs the Tauri prerequisites for Windows
cd src-tauri
cargo test --lib             # Rust unit tests
```

`npm run tauri:build` builds the installer. It has not been run yet.

### Android

Create `mobile-android/local.properties` with your SDK path. This file is git-ignored.

```bash
cd mobile-android
./gradlew testDebugUnitTest assembleDebug
```

On an emulator, the default server address is `http://10.0.2.2:4000/api/v1`. On a physical phone, enter your computer's address on the local network in **Settings** (or on the sign-in screen).

## Tests

Commands below match the scripts in `package.json` and the CI workflow.

| Part | Command | Notes |
|---|---|---|
| Backend unit | `npm run test:unit -w @nexora/backend` | Filename policy and transfer state |
| Backend e2e | `npm run test:e2e -w @nexora/backend` | Needs the local PostgreSQL; uses a test database. Pairing, transfers and user isolation |
| Website | `npm test --prefix frontend` | Vitest |
| Website typecheck and lint | `npm run typecheck --prefix frontend`, `npm run lint --prefix frontend` | |
| Desktop UI | `npm test --prefix desktop` | Vitest |
| Desktop Rust | `cargo test --lib --locked` in `desktop/src-tauri` | Includes LAN tests on loopback |
| Android | `./gradlew testDebugUnitTest` in `mobile-android` | JVM tests, with a fake laptop for LAN |

The counts and the dates of the last verified runs are in [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md). No test uses a physical phone, a real Wi-Fi network or Wi-Fi Direct.

## Documentation

- [Project status](docs/PROJECT_STATUS.md): what is implemented, tested, verified on hardware, and planned
- [Architecture](docs/ARCHITECTURE.md)
- [API guide](docs/API.md) and [full API contract](docs/api/contract.md)
- [LAN protocol](docs/LAN_PROTOCOL.md)
- [Testing](docs/TESTING.md) and [physical device testing](docs/PHYSICAL_DEVICE_TESTING.md)
- [Device compatibility](docs/DEVICE_COMPATIBILITY.md) and [vendor API comparison](docs/VENDOR_API_COMPARISON.md)
- [Local offline mode (planned)](docs/LOCAL_OFFLINE_MODE.md)
- [Security](docs/SECURITY.md), [filename policy](docs/security/filename-policy.md), [desktop credentials](docs/security/desktop-credentials.md)
- [Deployment](docs/DEPLOYMENT.md), [hosting comparison](docs/HOSTING_COMPARISON.md), [production readiness](docs/PRODUCTION_READINESS.md), [release checklist](docs/RELEASE_CHECKLIST.md)
- [Changelog](CHANGELOG.md) and [contributing guide](CONTRIBUTING.md)

## Not yet verified

Stated plainly, so nobody assumes otherwise:

- **No physical phone and laptop have been tested together.** LAN pairing, discovery (mDNS), approval, and transfers over Wi-Fi are verified only with loopback tests and fakes.
- **Android** has not been installed and run on a device. Its Gradle build and unit tests run in CI.
- **Windows desktop** has not been run in the Tauri window for the Local network screen. The installer has not been built.
- **Server transfers over the internet** to a deployed backend have not been tested. Nothing is deployed.
- **Android background work** (foreground service, process-death recovery, Android 15 time limit) is built but has not been run on a device.
- **Notification mirroring**, realtime transfer events, Device Hub hardware adapters, Samsung Health, Fitbit and Garmin are not implemented, as described above.

## License

No license has been chosen yet. Until one is added, the code is not licensed for reuse.
