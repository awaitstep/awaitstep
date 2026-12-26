---
title: Database
---

# Database

AwaitStep stores all application data (users, projects, workflows and connections) in a relational database: SQLite by default, or PostgreSQL.

## Choose one

<a id="sqlite-default"></a><a id="postgresql"></a>

::: code-group

```bash [SQLite (default)]
# .env: omit DATABASE_URL entirely.
# The file is /app/data/awaitstep.db, or in DATA_DIR when that is set.
```

```bash [PostgreSQL]
# .env
DATABASE_URL=postgresql://user:password@host:5432/awaitstep
```

:::

- **SQLite** requires zero configuration. When `DATABASE_URL` is unset, AwaitStep creates a SQLite file at `/app/data/awaitstep.db` inside the container (in `DATA_DIR` when that is set, as when you run [from source](./from-source)). It is the simplest option for one server. Make sure `/app/data` is a persistent Docker volume:

  ```yaml
  volumes:
    - awaitstep-data:/app/data
  ```

- **PostgreSQL**: AwaitStep is compatible with any PostgreSQL 14+ server, including managed services like Supabase, Neon, and Railway.

:::tip Serverless Postgres
If you use Neon or another serverless Postgres provider, prefer a pooled connection string to avoid connection exhaustion.
:::

Pick before you start: there is no tool to move an instance from SQLite to PostgreSQL later.

Either way, run one AwaitStep process. Rate limits and the instance settings cache live in each process, so more than one replica gives each its own limits.

## Cloudflare Workers

On Workers the database is D1, Cloudflare's SQLite, or your PostgreSQL through Hyperdrive. `DATABASE_URL` is not read there: the deploy settings choose (`CF_D1_DATABASE_ID` or `CF_HYPERDRIVE_ID`), and the migrations run at deploy time, not at startup. See [Cloudflare Workers](./cloudflare-workers#postgresql-through-hyperdrive).

## Migrations

Database migrations run automatically on startup. You do not need to run any migration commands manually. If a migration fails, the container will exit with a non-zero code. Check the logs for details.

## Backups

<a id="sqlite"></a><a id="postgresql-1"></a>

::: info Keep the .env, apart from the backups
Restoring needs both the backup and the `.env`: the `.env` holds `TOKEN_ENCRYPTION_KEY`, which stored credentials need. Keep a copy of the `.env` somewhere safe, but not next to the backups. Anyone with both can read every stored credential.
:::

::: code-group

```bash [SQLite]
# Find <volume> with: docker volume ls | grep awaitstep-data
docker compose stop awaitstep
docker run --rm \
  -v <volume>:/data \
  -v "$PWD":/backup \
  alpine sh -c 'umask 077 && tar czf /backup/awaitstep-$(date +%F).tgz -C /data .'
docker compose start awaitstep
```

```bash [PostgreSQL]
# From a machine that can reach the database, with DATABASE_URL from .env
(umask 077 && pg_dump "$DATABASE_URL" > awaitstep_$(date +%Y%m%d).sql)
```

:::

**SQLite:** SQLite runs in WAL mode, so the data lives in three files in `/app/data`: `awaitstep.db`, `awaitstep.db-wal` and `awaitstep.db-shm`. A backup needs all three. Copying only `awaitstep.db` while AwaitStep runs can miss recent changes. The image has no SQLite command-line tool, so the command above copies the whole volume. It stops AwaitStep, makes the copy with a throwaway container, then starts AwaitStep again (the volume name is under [Data persistence](./docker-compose#data-persistence)). It leaves `awaitstep-<date>.tgz` in the current folder, readable by its owner only (on Linux the owner is root, so use `sudo` to move it).

**PostgreSQL:** the database is outside the AwaitStep volume, so back it up where it runs. The `umask` makes the dump readable by its owner only.

**Check:** the backup file is there and not empty: `ls -l awaitstep-*.tgz` or `ls -l awaitstep_*.sql`.

### Restoring

<a id="restoring-sqlite"></a>

Restore with the same `.env` you used for the backup. With a new `TOKEN_ENCRYPTION_KEY`, stored credentials cannot be decrypted.

::: danger Replacing data deletes the volume
The "replace existing data" tab runs `docker compose down -v`, which deletes the volume and the database in it. Take the backup you want to keep before you run it.
:::

::: code-group

```bash [SQLite, new server or folder]
# Create the containers and the volume without starting them,
# unpack the archive into the volume, then start.
docker compose up --no-start
docker run --rm \
  -v <volume>:/data \
  -v "$PWD":/backup \
  alpine tar xzf /backup/awaitstep-2026-01-01.tgz -C /data
docker compose up -d
```

```bash [SQLite, replace existing data]
# down -v deletes the volume and the database in it:
# take the backup you want to keep before this.
docker compose down -v
docker compose up --no-start
docker run --rm \
  -v <volume>:/data \
  -v "$PWD":/backup \
  alpine tar xzf /backup/awaitstep-2026-01-01.tgz -C /data
docker compose up -d
```

```bash [PostgreSQL]
psql "$DATABASE_URL" < awaitstep_20260101.sql
```

:::

**Check:** `docker compose ps` shows `healthy`, and you can sign in and see your workflows.
