# NEXORA

NEXORA is a cross-device ecosystem: a backend API, a website, a Windows desktop app and an Android app that pair devices and transfer files.

**Status:** development. Server-mediated file transfer is implemented and tested. Local offline transfer between a phone and a laptop is **not implemented yet**. Nothing here has been deployed to production. See [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md) for what works, what is tested, and what is not.

## Repository layout

| Path | What it is |
|---|---|
| `backend/` | NestJS API, Prisma schema and migrations, unit and end-to-end tests |
| `frontend/` | Next.js website |
| `desktop/` | Tauri 2 Windows app: React UI in `desktop/src`, Rust core in `desktop/src-tauri` |
| `mobile-android/` | Native Kotlin and Jetpack Compose app |
| `packages/shared-types/` | Shared TypeScript types (used by the backend) |
| `docs/` | Architecture, API, testing, security, status and planning documents |
| `images/` | Reference images used for design |
| `.github/workflows/` | CI pipeline |

## Requirements

- Node.js 22 or newer and npm.
- PostgreSQL 16 for the backend (a local instance; never a remote database for development).
- Rust stable (MSVC on Windows) for the desktop core.
- JDK 17 and the Android SDK for the Android app.

## Setup for a new developer

```bash
git clone https://github.com/hvs0/NEXORA.git
cd NEXORA
git switch develop
npm ci                                  # root workspaces (backend and shared types)
npm ci --prefix frontend
npm ci --prefix desktop
npm run build --workspace packages/shared-types
```

### Backend

1. Create a local PostgreSQL database for development, and a separate `nexora_test` database for tests.
2. Copy `.env.example` to `backend/.env` and set `DATABASE_URL` to a **localhost** address. Set `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` to random values, for example `openssl rand -base64 48`.
3. Apply migrations and start:

```bash
cd backend
npm run prisma:generate
npm run prisma:deploy        # applies migrations to the database in backend/.env
npm run build
npm run start                # http://localhost:4000/api/v1, Swagger at /api/docs
```

`npm run start` and `npm run prisma:*` route through `scripts/db-run.cjs`, which refuses any database host other than localhost.

4. Run tests:

```bash
npm run test:unit
npm run test:e2e             # needs the local PostgreSQL; creates nexora_test*
```

### Website

```bash
cd frontend
cp .env.example .env.local   # set NEXT_PUBLIC_API_URL=http://localhost:4000/api/v1
npm run dev                  # http://localhost:3000
```

Set `CORS_ORIGINS=http://localhost:3000` in `backend/.env` for the website on that port.

### Windows desktop

```bash
cd desktop
npm run dev                  # UI only
cd src-tauri
cargo test --lib             # Rust unit tests
```

Running the full desktop app with `npm run tauri dev` requires the Tauri prerequisites for Windows. The installer is not yet built (`npm run tauri build`).

### Android

Create `mobile-android/local.properties` with your SDK path (this file is not committed):

```bash
cd mobile-android
./gradlew testDebugUnitTest assembleDebug
```

The emulator default server URL is `http://10.0.2.2:4000/api/v1`.

## Documentation

- [Project status](docs/PROJECT_STATUS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [API](docs/API.md) and [full contract](docs/api/contract.md)
- [Testing](docs/TESTING.md)
- [Security](docs/SECURITY.md)
- [Local offline mode (planned)](docs/LOCAL_OFFLINE_MODE.md)
- [Device compatibility](docs/DEVICE_COMPATIBILITY.md)
- [Production readiness](docs/PRODUCTION_READINESS.md)
- [Release checklist](docs/RELEASE_CHECKLIST.md)
- [Deployment](docs/DEPLOYMENT.md)
- [Contributing](CONTRIBUTING.md)

## License

No license has been chosen yet. Until one is added, the code is not licensed for reuse.
