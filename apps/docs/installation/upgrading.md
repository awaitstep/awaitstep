---
title: Upgrading
---

# Upgrading

Upgrading is three steps: back up, pull the new image and recreate the container, then check that it started.

## Before upgrading

Take a backup first. See [Database](./database#backups). Keep a copy of your `.env` too.

Note the image you run now, in case you need to go back to it:

```bash
docker image inspect --format '{{index .RepoDigests 0}}' ghcr.io/awaitstep/awaitstep:latest
```

It prints `ghcr.io/awaitstep/awaitstep@sha256:…`. If you pinned a tag, use that tag in the command.

## Pull and recreate

```bash
docker compose pull && docker compose up -d
```

This keeps your data. The database lives in a Docker volume, and `up -d` recreates only the containers whose image changed.

:::danger
Never use `docker compose down -v` to upgrade. `-v` deletes the data volume, and the SQLite database with it. Plain `docker compose down` is safe: it removes the containers and keeps the volume.
:::

**Check:** the logs show the new version starting cleanly, and `/api/health` answers `{"status":"ok","runtime":"node"}`:

```bash
docker compose logs awaitstep
curl -fsS http://localhost:8080/api/health   # or your address
```

Database migrations run automatically on startup. You do not need to run any migration commands manually. If a migration fails, the container exits: check the logs.

If you used the install script, the containers are named `awaitstep` and `awaitstep-caddy`. Compose commands work the same, and you can also see them with `docker ps`.

## Choosing a version

The compose file names the image tag. Check the [GitHub Container Registry](https://github.com/awaitstep/awaitstep/pkgs/container/awaitstep) for the tags that exist.

- `latest` follows stable releases only. A beta is never `latest`.
- Pinning an exact tag, such as `ghcr.io/awaitstep/awaitstep:2.0.0`, keeps upgrades under your control: nothing changes until you edit the tag.

```yaml
# docker-compose.yml
services:
  awaitstep:
    image: ghcr.io/awaitstep/awaitstep:latest
```

With `latest`, the command under [Pull and recreate](#pull-and-recreate) is the whole upgrade. With a pinned tag, change the tag first, then run:

```bash
docker compose pull && docker compose up -d
```

## Rollback

If the new version has a problem, set `image:` in the compose file to the image you noted before upgrading, or the tag you had pinned, and run the same command.

:::warning
Migrations that have already run cannot be automatically reversed. If a new version includes a destructive schema migration, rolling back the image does not undo the migration. Restore the database from the backup you took before upgrading to fully revert. See [Database → Restoring](./database#restoring).
:::
