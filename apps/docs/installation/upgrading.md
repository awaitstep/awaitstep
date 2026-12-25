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

## Upgrading from 1.x

A 1.x instance made by the old install script carries settings that 2.x no longer wants. Back up first (above), then, in the install folder:

1. **Remove the local dev route.** Delete `ENABLE_LOCAL_DEV=true` from `.env`, and the `handle /local-dev/* { … }` block from the `Caddyfile`. 2.x still honours the setting, but the dashboard no longer uses those routes, and they run workflow code on the server.
2. **Let Caddy name the visitor.** Add a secret to `.env`:

   ```bash
   echo "TRUSTED_PROXY_SECRET=$(openssl rand -hex 32)" >> .env
   ```

   AwaitStep reads it from `.env`. Pass it to the `caddy` service in `docker-compose.yml` too (`TRUSTED_PROXY_SECRET: ${TRUSTED_PROXY_SECRET}` under its `environment:`), and add these lines inside each `reverse_proxy` block of the `Caddyfile`:

   ```
   header_up X-AwaitStep-Proxy {$TRUSTED_PROXY_SECRET}
   header_up X-AwaitStep-Client {client_ip}
   ```

   See [Visitor Addresses](./visitor-addresses#your-own-proxy-trusted-proxy-secret) for why.

3. **Name the owner.** Add `INSTANCE_OWNER_EMAIL=you@example.com` to `.env`. See [Instance Settings](./instance-settings#who-owns-the-instance).
4. **Pull and recreate**, as above, and check `/api/health`.

The database changes between 1.x and 2.x run once at startup and can't be undone; going back to 1.x means restoring the backup.

## Choosing a version

The compose file names the image tag. [GitHub Releases](https://github.com/awaitstep/awaitstep/releases) shows the current stable and pre-release versions, and the [GitHub Container Registry](https://github.com/awaitstep/awaitstep/pkgs/container/awaitstep) lists the tags that exist.

| Tag                                          | Moves to                                            |
| -------------------------------------------- | --------------------------------------------------- |
| `latest`, `stable`                           | The newest production release, for example `1.1.14` |
| `beta`                                       | The newest beta, for example `2.0.0-beta.3`         |
| `alpha`                                      | The newest alpha                                    |
| An exact version, for example `2.0.0-beta.3` | Never moves                                         |

`latest` and `stable` are the production channel; a beta or alpha never becomes `latest`. `beta` and `alpha` move as new prereleases are published, so pin an exact version when you need the image to stay put.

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

## Verifying an image

Images are signed with [cosign](https://docs.sigstore.dev/cosign/) without a long-lived key when the Docker Publish workflow builds them, and each carries build provenance and an SBOM. The signatures use the cosign v3 bundle format, so use cosign 3.1.1 or later. To check that an image was published by this repository's workflow:

```bash
cosign verify \
  --certificate-identity https://github.com/awaitstep/awaitstep/.github/workflows/docker-publish.yml@refs/heads/main \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  ghcr.io/awaitstep/awaitstep:latest
```

Use `@refs/heads/dev` in the identity for an alpha image. The stable image is the beta image the release was tested as, so the signature made for the beta verifies the stable tag too. To read the provenance and SBOM attached to an image:

```bash
docker buildx imagetools inspect ghcr.io/awaitstep/awaitstep:latest --format '{{ json .Provenance }}'
docker buildx imagetools inspect ghcr.io/awaitstep/awaitstep:latest --format '{{ json .SBOM }}'
```

Images published before these checks were added do not carry them.

## Rollback

If the new version has a problem, set `image:` in the compose file to the image you noted before upgrading, or the tag you had pinned, and run the same command.

:::warning
Migrations that have already run cannot be automatically reversed. If a new version includes a destructive schema migration, rolling back the image does not undo the migration. Restore the database from the backup you took before upgrading to fully revert. See [Database → Restoring](./database#restoring).
:::
