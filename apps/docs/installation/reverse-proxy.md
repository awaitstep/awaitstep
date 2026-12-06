---
title: Reverse Proxy
---

# Reverse Proxy

A reverse proxy gives AwaitStep your domain and TLS, so people use one address, and tells it who each visitor is. The compose file on [Docker Compose](./docker-compose) already has Caddy doing this for `http://localhost:8080`.

## One port or two

AwaitStep listens on two ports. Port `3000` serves the dashboard and answers `/api` itself, in the same process, so it is enough on its own. Port `8080` is the API alone, for proxies that send `/api` there. [Environment Variables](./environment-variables#address-and-ports) has a diagram of both ports.

The examples below send `/api/*` to `8080` and everything else to `3000`. Both name the AwaitStep service `awaitstep`, as the compose file does, so they work when the proxy runs in the same compose project. For a proxy outside Docker, publish the ports on the loopback address (`127.0.0.1:8080:8080` and `127.0.0.1:3000:3000`) and use `localhost` instead of `awaitstep`.

Both send two headers that prove the proxy may name the client: `X-AwaitStep-Proxy`, the `TRUSTED_PROXY_SECRET` from AwaitStep's `.env`, and `X-AwaitStep-Client`, the visitor's address. See [Visitor Addresses](./visitor-addresses).

## Configure the proxy

[Caddy](https://caddyserver.com) is recommended: it gets and renews TLS certificates from Let's Encrypt by itself, so it is the simplest choice for most self-hosted deployments.

::: code-group

```txt [Caddy]
# Caddyfile
workflows.example.com {
  handle /api/* {
    reverse_proxy awaitstep:8080 {
      header_up X-AwaitStep-Proxy {$TRUSTED_PROXY_SECRET}
      header_up X-AwaitStep-Client {client_ip}
    }
  }
  handle {
    reverse_proxy awaitstep:3000 {
      header_up X-AwaitStep-Proxy {$TRUSTED_PROXY_SECRET}
      header_up X-AwaitStep-Client {client_ip}
    }
  }
}
```

```nginx [nginx]
server {
    listen 80;
    server_name workflows.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    server_name workflows.example.com;

    ssl_certificate     /etc/letsencrypt/live/workflows.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/workflows.example.com/privkey.pem;

    # The API
    location /api/ {
        proxy_pass         http://awaitstep:8080;
        proxy_http_version 1.1;

        proxy_set_header Host              $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        # Proves this proxy may name the client (see below).
        include /etc/nginx/awaitstep-proxy.conf;

        # Required for Server-Sent Events (live log streaming)
        proxy_set_header Connection        "";
        proxy_buffering                    off;
        proxy_cache                        off;
        chunked_transfer_encoding          on;
    }

    # The web UI
    location / {
        proxy_pass         http://awaitstep:3000;
        proxy_http_version 1.1;

        proxy_set_header Host              $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        include /etc/nginx/awaitstep-proxy.conf;
    }
}
```

:::

Then finish the one you picked:

### Caddy

1. In the compose file, replace the `ports` and `configs` of the `caddy` service so it serves ports 80 and 443 and reads the Caddyfile:

   ```yaml
   caddy:
     image: caddy:2-alpine
     restart: unless-stopped
     environment:
       TRUSTED_PROXY_SECRET: ${TRUSTED_PROXY_SECRET}
     ports:
       - '80:80'
       - '443:443'
     volumes:
       - ./Caddyfile:/etc/caddy/Caddyfile:ro
       - caddy-data:/data
       - caddy-config:/config
   ```

2. Add `caddy-data:` and `caddy-config:` under `volumes:`.
3. Point the domain's DNS at the server, and open ports 80 and 443.

Caddy handles HTTPS, the redirect from HTTP, and certificate renewal.

::: tip Where the secret lives
Caddy reads `{$TRUSTED_PROXY_SECRET}` from its environment, so the secret stays in `.env`. In a `configs: content:` block, as on the Docker Compose page, write it as `{$$TRUSTED_PROXY_SECRET}`.
:::

### nginx

The configuration above reads its certificate from `/etc/letsencrypt`, so get the certificate before you add it.

1. Put the two proof headers in their own file, `/etc/nginx/awaitstep-proxy.conf`, with the value of `TRUSTED_PROXY_SECRET` from AwaitStep's `.env`:

   ```nginx
   proxy_set_header X-AwaitStep-Proxy  "<TRUSTED_PROXY_SECRET>";
   proxy_set_header X-AwaitStep-Client $remote_addr;
   ```

2. The file holds the secret, so only root and nginx should read it. The main configuration stays shareable:

   ```bash
   sudo chown root:www-data /etc/nginx/awaitstep-proxy.conf   # nginx's group: www-data on Debian/Ubuntu, nginx on others
   sudo chmod 640 /etc/nginx/awaitstep-proxy.conf
   ```

3. Point the domain's DNS at the server, open ports 80 and 443, and get the Let's Encrypt certificate with [Certbot](https://certbot.eff.org), which also renews it. `certonly` leaves your nginx files alone:

   ```bash
   sudo certbot certonly --nginx -d workflows.example.com
   ```

   **Check:** `sudo ls /etc/letsencrypt/live/workflows.example.com/` lists `fullchain.pem` and `privkey.pem`.

4. Add the configuration above to nginx, check it with `nginx -t`, and reload nginx.

   **Check:** `https://workflows.example.com` loads the sign-in page.

::: warning Live logs need the SSE lines
The SSE headers (`proxy_buffering off`, `proxy_cache off`, `Connection ""`) are required on the API location. Without them, the live logs on the Deploy page, run pages and test runs do not update.
:::

## Update BETTER_AUTH_URL

Set `BETTER_AUTH_URL` in `.env` to the public URL, and apply it with `docker compose up -d`:

```bash
BETTER_AUTH_URL=https://workflows.example.com
```

**Check:** open `https://workflows.example.com/api/health`. It answers `{"status":"ok","runtime":"node"}`.

::: warning Anyone who can reach it can sign up
Anyone who can reach the instance can sign up and create an organization. If it is not meant for everyone, put it behind [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/), a firewall or a VPN.
:::

Test sessions need no proxy route: AwaitStep reaches them inside the container.

## Moved to Visitor Addresses

These sections now live on [Visitor Addresses](./visitor-addresses):

- <a id="client-addresses-and-rate-limits"></a>Client addresses and rate limits → [Visitor Addresses](./visitor-addresses#how-awaitstep-learns-the-address)
- <a id="check-that-visitors-can-t-pick-their-own-address"></a>Check that visitors can't pick their own address → [Visitor Addresses](./visitor-addresses#check-that-visitors-can-t-pick-their-own-address)
- <a id="docker-desktop"></a>Docker Desktop → [Visitor Addresses](./visitor-addresses#docker-desktop)
- <a id="ipv6"></a>IPv6 → [Visitor Addresses](./visitor-addresses#ipv6)
- <a id="behind-cloudflare"></a>Behind Cloudflare → [Visitor Addresses](./visitor-addresses#behind-cloudflare)
- <a id="cloudflare-tunnel"></a>Cloudflare Tunnel → [Visitor Addresses](./visitor-addresses#cloudflare-tunnel)
