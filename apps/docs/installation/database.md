---
title: Database
---

# Database

AwaitStep stores all application data — users, projects, workflows, and connections — in a relational database.

## SQLite (default)

SQLite requires zero configuration. When `DATABASE_URL` is unset, AwaitStep creates a SQLite file at `/app/data/awaitstep.db` inside the container (in `DATA_DIR` when that is set, as when you run [from source](./from-source)).

This is the recommended option for single-node deployments and self-hosted setups where simplicity is more important than horizontal scaling.

```bash
# .env — omit DATABASE_URL entirely
```

Make sure `/app/data` is a persistent Docker volume:

```yaml
volumes:
  - awaitstep-data:/app/data
```

## PostgreSQL

Set `DATABASE_URL` to a standard PostgreSQL connection string:

```bash
DATABASE_URL=postgresql://user:password@host:5432/awaitstep
```

AwaitStep is compatible with any PostgreSQL 14+ server, including managed services like Supabase, Neon, and Railway.

:::tip
If you use Neon or another serverless Postgres provider, prefer a pooled connection string to avoid connection exhaustion.
:::

## Cloudflare Workers

On Workers the database is D1, Cloudflare's SQLite, or your PostgreSQL through Hyperdrive. `DATABASE_URL` is not read there: the deploy settings choose (`CF_D1_DATABASE_ID` or `CF_HYPERDRIVE_ID`), and the migrations run at deploy time, not at startup. See [Cloudflare Workers](./cloudflare-workers#postgresql-through-hyperdrive).

## Migrations

Database migrations run automatically on startup. You do not need to run any migration commands manually. If a migration fails, the container will exit with a non-zero code — check the logs for details.

## Backups

### SQLite

SQLite runs in WAL mode, so the data lives in three files in `/app/data`: `awaitstep.db`, `awaitstep.db-wal` and `awaitstep.db-shm`. A backup needs all three. Copying only `awaitstep.db` while AwaitStep runs can miss recent changes.

The image has no SQLite command-line tool, so copy the files instead. Stop AwaitStep, copy the whole volume with a throwaway container, then start it again. Find your volume name with `docker volume ls | grep awaitstep-data` (see [Data persistence](./docker-compose#data-persistence)):

```bash
docker compose stop awaitstep
docker run --rm \
  -v <volume>:/data \
  -v "$PWD":/backup \
  alpine sh -c 'umask 077 && tar czf /backup/awaitstep-$(date +%F).tgz -C /data .'
docker compose start awaitstep
```

This leaves `awaitstep-<date>.tgz` in the current folder, readable by its owner only (on Linux the owner is root, so use `sudo` to move it).

Restoring needs both the archive and the `.env`: the `.env` holds `TOKEN_ENCRYPTION_KEY`, which stored credentials need. Keep a copy of the `.env` somewhere safe, but not next to the archives. Anyone with both can read every stored credential.

### Restoring SQLite

Restore with the same `.env` you used for the backup. With a new `TOKEN_ENCRYPTION_KEY`, stored credentials cannot be decrypted.

On a new server or a new folder, create the containers and the volume without starting them, unpack the archive into the volume, then start:

```bash
docker compose up --no-start
docker run --rm \
  -v <volume>:/data \
  -v "$PWD":/backup \
  alpine tar xzf /backup/awaitstep-2026-01-01.tgz -C /data
docker compose up -d
```

To replace data an installation already has, delete its volume first, then restore into a fresh one. `down -v` deletes the volume and the database in it, so take the backup you want to keep before this:

```bash
docker compose down -v
docker compose up --no-start
docker run --rm \
  -v <volume>:/data \
  -v "$PWD":/backup \
  alpine tar xzf /backup/awaitstep-2026-01-01.tgz -C /data
docker compose up -d
```

### PostgreSQL

The database is outside the AwaitStep volume, so back it up where it runs. Run `pg_dump` from a machine that can reach the database, with `DATABASE_URL` set to the value from `.env`:

```bash
(umask 077 && pg_dump "$DATABASE_URL" > awaitstep_$(date +%Y%m%d).sql)
```

Restore the same way, with `psql`:

```bash
psql "$DATABASE_URL" < awaitstep_20260101.sql
```

The `umask` makes the dump readable by its owner only. As with SQLite, keep the `.env` apart from the dumps, and keep a copy of it: a restore needs its `TOKEN_ENCRYPTION_KEY`.
