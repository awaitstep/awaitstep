---
title: Health Checks
---

# Health Checks

## Health endpoint

AwaitStep exposes a health check endpoint:

```
GET /api/health
```

Returns `200 OK` with a JSON body when the server is up:

```json
{ "status": "ok", "runtime": "node" }
```

It needs no sign-in, and it does not query the database. It tells you the server is answering, not that every dependency is well.

## Docker healthcheck

The image has `curl`, so the healthcheck uses it. The [Docker Compose](./docker-compose) page's compose file has it already. Run `docker compose ps` and look for `healthy` in the `STATUS` column.

If you write your own compose file, add this to the AwaitStep service, so Docker knows when the container is ready and can report when it is not:

```yaml
services:
  awaitstep:
    image: ghcr.io/awaitstep/awaitstep:2.0.0-beta.0
    restart: unless-stopped
    expose:
      - '8080'
      - '3000'
    env_file:
      - .env
    volumes:
      - awaitstep-data:/app/data
    healthcheck:
      test: ['CMD', 'curl', '-fsS', 'http://localhost:8080/api/health']
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 10s

  # caddy: as on the Docker Compose page

volumes:
  awaitstep-data:
```

`start_period` gives the container 10 seconds to initialize before failed health checks count toward `retries`. A container marked `unhealthy` is not restarted by `restart: unless-stopped`; Docker only reports it.

## Monitoring integrations

The `/api/health` endpoint is compatible with any uptime monitoring service that supports HTTP checks (UptimeRobot, Betterstack, Checkly, etc.). Point the monitor at `https://workflows.example.com/api/health` and alert on any non-2xx response.
