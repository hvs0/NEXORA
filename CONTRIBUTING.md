# Contributing to NEXORA

## Branches

| Branch | Purpose |
|---|---|
| `main` | Stable, release-ready code. Only receives merges from `develop` or approved `fix/*` branches. |
| `develop` | Integration branch. Feature work lands here first. |
| `feature/backend-*` | Backend work (NestJS, Prisma, API). |
| `feature/frontend-*` | Website work (Next.js). |
| `feature/android-*` | Android app work (Kotlin). |
| `feature/desktop-*` | Windows desktop work (Tauri, Rust, React). |
| `fix/*` | Bug fixes. Branch from `develop`, or from `main` for a hotfix. |

Never commit directly to `main` or `develop`.

## Workflow

1. Branch from `develop`: `git switch develop && git pull && git switch -c feature/backend-transfer-resume`.
2. Make small, testable changes. Run the tests for the area you changed (see `docs/TESTING.md`).
3. Commit with a conventional commit message (below).
4. Push the branch and open a pull request into `develop`.
5. The pull request needs a passing `CI` run and a description with test evidence (see below).
6. Squash-merge feature branches into `develop`. Use a merge commit for `develop` to `main` release merges, so the release history is kept.

Keep branches current by rebasing onto `develop` before review, or merging `develop` in. Never force-push a branch that others have reviewed.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <short summary>

<optional body: why, not what>
```

- Types: `feat`, `fix`, `docs`, `test`, `refactor`, `chore`, `ci`, `security`.
- Scopes: `backend`, `frontend`, `desktop`, `android`, `shared`, `ci`, `docs`.
- Example: `fix(backend): reject chunk uploads with a stale offset`

## Pull requests

Each pull request must include:

- **Summary:** what changed and why.
- **Scope:** which apps and packages are affected.
- **Test evidence:** the exact commands run and their results, for example `npm run test:e2e: 16 pass, 0 fail`.
- **Not verified:** anything that was not run (for example physical-device tests). Do not claim a feature works without evidence.
- **Security notes:** any change to authentication, authorization, file handling or secrets.

## Secrets and local files

Never commit:

- `.env` files (only `.env.example` is tracked).
- Android keystores (`*.jks`, `*.keystore`) or `mobile-android/local.properties`.
- Database credentials, API keys, tokens or private keys.
- Build output: `node_modules`, `.next`, `dist`, `dist-test`, `target`, `build`.

Use local development databases only. Tests must target a `nexora_test*` database on `localhost`.

## Local setup

See `README.md` for setup steps and `docs/DEPLOYMENT.md` for hosting.
