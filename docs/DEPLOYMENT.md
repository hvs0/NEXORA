# Deployment

**Status: not deployed.** No production hosting, database, domain or secret store has been set up. Hosting options and costs are in [HOSTING_COMPARISON.md](HOSTING_COMPARISON.md). Nothing will be deployed or paid for without explicit approval.

## Target shape (proposed, not built)

- Website: Next.js on a managed Node host or static-capable host.
- Backend: NestJS as a Node process with a health check on `/healthz` and `/readyz`.
- Database: managed PostgreSQL with automated backups.
- Transfer storage: the backend currently writes transfer files to local disk (`TRANSFER_STORAGE_DIR`). A managed host with ephemeral disks will lose them. Object storage is required before production hosting of transfers.
- Redis: not used. The rate limiter is in-process, and realtime fan-out is per instance. A second backend instance would need a shared store.

## Configuration

Set these as secrets in the host, never in Git: `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, SMTP credentials (if email is enabled), `CORS_ORIGINS`, `TRANSFER_STORAGE_DIR`. Use `.env.example` as the list of variables.

## Migration safety

- Run `prisma migrate deploy` only, never `migrate dev` or `migrate reset`, against any shared database.
- Take a backup before each migration and record its name.
- Review each migration for destructive statements before applying.

## Rollback

1. Stop routing traffic to the new release (or redeploy the previous build).
2. Restore the database from the pre-migration backup only if the migration itself is faulty; otherwise leave the schema and roll back code.
3. Verify `/healthz`, `/readyz`, login and a transfer listing.

These steps are a plan. They have not been rehearsed.
