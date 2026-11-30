---
title: Reverse Proxy
---

# Reverse Proxy

AwaitStep serves two ports: the API on `8080` and the web UI on `3000`. A reverse proxy in front sends `/api/*` to port `8080` and everything else to port `3000`, so people use one address. It also handles TLS and your domain. The compose file on [Docker Compose](./docker-compose) already has Caddy doing this for `http://localhost:8080`.

Both examples below name the AwaitStep service `awaitstep`, as the compose file does, so they work when the proxy runs in the same compose project. For a proxy outside Docker, publish the ports on the loopback address (`127.0.0.1:8080:8080` and `127.0.0.1:3000:3000`) and use `localhost` instead of `awaitstep`.

Both send two headers that prove the proxy may name the client: `X-AwaitStep-Proxy`, the `TRUSTED_PROXY_SECRET` from AwaitStep's `.env`, and `X-AwaitStep-Client`, the visitor's address. See [Client addresses](#client-addresses-and-rate-limits).

## Caddy (recommended)

[Caddy](https://caddyserver.com) automatically provisions and renews TLS certificates via Let's Encrypt. It is the simplest option for most self-hosted deployments.

```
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

In the compose file, replace the `ports` and `configs` of the `caddy` service so it serves ports 80 and 443 and reads this file:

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

and add `caddy-data:` and `caddy-config:` under `volumes:`. Caddy reads `{$TRUSTED_PROXY_SECRET}` from its environment, so the secret stays in `.env`. (In a `configs: content:` block, as on the Docker Compose page, write it as `{$$TRUSTED_PROXY_SECRET}`.)

That is all that is required. Caddy handles HTTPS, HTTP to HTTPS redirects, and certificate renewal automatically. DNS for the domain must point at the server, and ports 80 and 443 must be open.

:::warning
Anyone who can reach the instance can sign up and create an organization. If it is not meant for everyone, put it behind [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/), a firewall or a VPN.
:::

Test sessions need no proxy route: AwaitStep reaches them inside the container.

## nginx

```nginx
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

Put the two proof headers in their own file, `/etc/nginx/awaitstep-proxy.conf`, with the value of `TRUSTED_PROXY_SECRET` from AwaitStep's `.env`:

```nginx
proxy_set_header X-AwaitStep-Proxy  "<TRUSTED_PROXY_SECRET>";
proxy_set_header X-AwaitStep-Client $remote_addr;
```

The file holds the secret, so only root and nginx should read it. The main configuration stays shareable:

```bash
sudo chown root:www-data /etc/nginx/awaitstep-proxy.conf   # nginx's group: www-data on Debian/Ubuntu, nginx on others
sudo chmod 640 /etc/nginx/awaitstep-proxy.conf
```

Then check the configuration with `nginx -t` and reload nginx.

:::warning
The SSE headers (`proxy_buffering off`, `proxy_cache off`, `Connection ""`) are required on the API location. Without them, the live deploy log stream in the UI will not work.
:::

Use [Certbot](https://certbot.eff.org) to obtain and auto-renew the Let's Encrypt certificate:

```bash
certbot --nginx -d workflows.example.com
```

## Update BETTER_AUTH_URL

After setting up the reverse proxy, update `BETTER_AUTH_URL` in your `.env` to match the public URL:

```bash
BETTER_AUTH_URL=https://workflows.example.com
```

Apply it with `docker compose up -d`.

## Client addresses and rate limits

AwaitStep rate-limits by client address and records it on sessions. A proxy
in front of it has to tell AwaitStep who the client is — and has to **prove**
it is the proxy, because an address cannot: workflow code AwaitStep runs for
test sessions reaches the API from the same host, and from the
same Docker network, as any proxy would.

- Generate a secret, put it in AwaitStep's `.env` as `TRUSTED_PROXY_SECRET`
  (`openssl rand -hex 32`), and give the same value to the proxy. The
  configurations above send it as `X-AwaitStep-Proxy` and name the client in
  `X-AwaitStep-Client`. The [install script](../getting-started/quickstart)
  does all of this for you.
- A request without the secret — a client reaching port `8080` directly,
  workflow code on the host — is keyed on its own connection, whatever
  headers it sends.
- Without `TRUSTED_PROXY_SECRET`, AwaitStep cannot tell who is behind the
  proxy, and every user shares the proxy's address and its rate limits. The
  startup log warns about it, and so does the first request that arrives
  with an `X-Forwarded-For` it had to ignore.

::: warning Upgrading from an earlier release
Earlier releases believed `X-Forwarded-For` from anyone. They no longer do:
after upgrading, a deployment behind a proxy keeps working, but every user
shares one set of rate limits until the proxy sends the secret. Add
`TRUSTED_PROXY_SECRET` to `.env`, add the `X-AwaitStep-Proxy` /
`X-AwaitStep-Client` lines above to your proxy configuration, and restart
both. Do not re-run the install script for this. It stops when it finds
the existing `.env`, and a fresh install makes a new `TOKEN_ENCRYPTION_KEY`
that cannot decrypt stored credentials.
:::

**Managed platforms** have load balancers that cannot add a header. There
are two settings for them, and AwaitStep refuses to start with both:

- `TRUSTED_PROXY_HOPS=1` for platforms that publish no address ranges
  (Railway, Render). AwaitStep takes the client from the last entry of
  `X-Forwarded-For`, the one the platform's proxy wrote; whatever a client
  wrote to the left of it is ignored. If a request arrives with no entry,
  it counts toward one shared limit. Use it only when the platform's proxy is
  the only way in: anything else that can reach the port directly (on
  Railway, another service over `*.railway.internal`; on Render, your other
  services on the private network) can name any client it likes. Connections
  from AwaitStep's own machine, where test-session workflow code runs, are
  never counted this way. If the audit log shows the same address for every
  sign-in, a second proxy may be appending too: try `2`, then run the check
  below. If it fails with `2`, go back to `1`.
- `TRUSTED_PROXIES` for platforms that publish their balancer's address range
  (CIDR). AwaitStep reads `X-Forwarded-For` from connections in that range.
  Never include loopback or the network AwaitStep itself runs on: workflow
  code could then name any client it likes.

A malformed value stops AwaitStep at startup rather than being ignored.

### Check that visitors can't pick their own address

Seeing your real address in the audit log proves the address is read; it
doesn't prove a forged one is ignored. Sign-in links are limited to 5 a minute
per address, so send 6, each claiming a different address. Use an email address
you own, since each request that gets through sends a link:

```sh
for i in 1 2 3 4 5 6; do
  curl -s -o /dev/null -w '%{http_code}\n' -X POST https://workflows.example.com/api/auth/sign-in/magic-link \
    -H 'Content-Type: application/json' -H 'Origin: https://workflows.example.com' \
    -H "X-Forwarded-For: 198.51.100.$i" -H "X-Real-IP: 198.51.100.$i" \
    -d '{"email":"you@example.com"}'
done
```

The sixth line must be `429`. Six `200`s mean visitors can choose the address
they're limited by: change the setting until the check passes.

DigitalOcean App Platform fits neither: its `X-Forwarded-For` names its own
ingress, not the visitor. Leave both unset there; every visitor then shares one
limit (see [DigitalOcean](./platforms/digitalocean#visitor-addresses)).

The limits are counted in memory, per process. They reset when the container
restarts and are not shared between instances — fine for the single-instance
deployment this guide sets up; a horizontally scaled deployment would need a
shared store.

## Docker Desktop

On Docker Desktop (macOS and Windows), published ports go through Docker's own proxy. Caddy, the audit log and the rate limits then see the Docker network gateway (`172.x.0.1`) instead of the visitor's address. This comes from Docker Desktop, not from an AwaitStep setting. On a Linux server, IPv4 visitors normally keep their real address.

In a test on Docker Desktop, a sign-in showed the gateway `172.21.0.1` as the session address, Caddy was `.3` on the same network, and the trusted-proxy check worked.

## IPv6

Docker networks are IPv4-only by default. An IPv6 visitor reaches Caddy through Docker's userland proxy, so AwaitStep sees the Docker gateway address instead of theirs.

Docker's fix is to turn on IPv6 for the compose network, with a subnet. We have not tested it with AwaitStep, so check the audit log after you apply it:

```yaml
networks:
  default:
    enable_ipv6: true
    ipam:
      config:
        - subnet: fd00:a57e::/64
```

## Behind Cloudflare

If Cloudflare proxies your domain, Caddy's peer is a Cloudflare edge address, and the audit log records that instead of the visitor. Tell Caddy to believe `CF-Connecting-IP`, but only from Cloudflare's published ranges, which are at <https://www.cloudflare.com/ips-v4> and <https://www.cloudflare.com/ips-v6>. Add this at the top of the Caddyfile, with the ranges filled in:

```
{
  servers {
    trusted_proxies static <the ranges from both lists, separated by spaces>
    client_ip_headers CF-Connecting-IP
  }
}
```

The [install script](../getting-started/quickstart) writes this for you when you give it a domain and answer no to Caddy-managed SSL: it fetches the ranges and puts them in the Caddyfile. With Caddy-managed SSL behind Cloudflare, add the block by hand.

Two more settings keep the hop from Cloudflare to your server safe:

- Set Cloudflare's SSL mode to **Full (strict)**, with Caddy managing the certificate, or use a [Cloudflare Tunnel](#cloudflare-tunnel). Never use **Flexible**: the hop from Cloudflare to your server is then plain HTTP. The install script's no-SSL mode is Flexible, so use it only for a test.
- Allow ports 80 and 443 only from Cloudflare's ranges in your firewall, or turn on [Authenticated Origin Pulls](https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/). Otherwise anyone can reach the server directly, around Cloudflare.

Anyone who can reach the instance can sign up and create an organization. If it is not meant for everyone, put it behind [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/), a firewall or a VPN.

## Cloudflare Tunnel

A Cloudflare Tunnel connects out from your server to Cloudflare, so you open no ports and need no certificate. Cloudflare serves your domain over HTTPS and sends the requests to Caddy through the tunnel. This setup was tested with a real domain over IPv4 and IPv6.

The tunnel makes your instance public, and anyone who can reach it can sign up and create an organization. For a private instance, put [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/) in front of the hostname.

### 1. Create the tunnel

In the Cloudflare dashboard, go to **Zero Trust → Networks → Tunnels** and create a tunnel (**Cloudflared**). Copy its token. Add a published application with your hostname, for example `workflows.example.com`, and set the service URL to **`http://caddy`**.

Leave the port off. The form rejects a URL with a port, such as `http://caddy:80`, with "Invalid service URL format". Port 80 is the default.

Add the token and your address to `.env`:

```bash
CLOUDFLARE_TUNNEL_TOKEN=your-tunnel-token
BETTER_AUTH_URL=https://workflows.example.com
```

If you sign in with GitHub or Google, add `https://workflows.example.com/api/auth/callback/github` (or `/google`) to that app's callback URLs. An email link needs nothing else.

### 2. Compose file

Based on the compose file on [Docker Compose](./docker-compose), this adds `cloudflared` to Caddy's network and gives Caddy a fixed address:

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
    networks:
      - stack

  caddy:
    image: caddy:2-alpine
    restart: unless-stopped
    environment:
      TRUSTED_PROXY_SECRET: ${TRUSTED_PROXY_SECRET}
    # No ports: everything arrives through the tunnel.
    configs:
      - source: caddyfile
        target: /etc/caddy/Caddyfile
    networks:
      stack:
        ipv4_address: 172.30.0.20

  cloudflared:
    image: cloudflare/cloudflared:latest
    restart: unless-stopped
    command: tunnel --no-autoupdate run
    environment:
      TUNNEL_TOKEN: ${CLOUDFLARE_TUNNEL_TOKEN}
    # Shares Caddy's network namespace. The service URL http://caddy
    # resolves to Caddy's own 172.30.0.20, so Caddy sees cloudflared
    # coming from that address.
    network_mode: 'service:caddy'
    depends_on:
      - caddy

networks:
  stack:
    ipam:
      config:
        - subnet: 172.30.0.0/24

configs:
  caddyfile:
    content: |
      {
        servers {
          trusted_proxies static 127.0.0.1/32 172.30.0.20/32
          client_ip_headers CF-Connecting-IP
        }
      }
      :80 {
        handle /api/* {
          reverse_proxy awaitstep:8080 {
            header_up X-AwaitStep-Proxy {$$TRUSTED_PROXY_SECRET}
            header_up X-AwaitStep-Client {client_ip}
          }
        }
        handle {
          reverse_proxy awaitstep:3000 {
            header_up X-AwaitStep-Proxy {$$TRUSTED_PROXY_SECRET}
            header_up X-AwaitStep-Client {client_ip}
          }
        }
      }

volumes:
  awaitstep-data:
```

Caddy trusts two addresses, `127.0.0.1` and its own `172.30.0.20`, and only processes inside Caddy's network namespace connect from them. cloudflared is one of them: it reaches `http://caddy` at `172.30.0.20`. Any other container on the network connects from its own address, which is not trusted, so it cannot fake a visitor's address.

Caddy publishes no port, so the tunnel, and with it Cloudflare Access, is the only way in. To check the stack from the server itself, run:

```bash
docker compose exec caddy wget -qO- http://localhost/api/health
```

If `172.30.0.0/24` clashes with another Docker network on your host, `docker compose up` fails with "Pool overlaps with other one". Pick another private subnet and change it in all three places: the `subnet`, the `ipv4_address` and the `trusted_proxies` line.

### 3. Check it

Open `https://workflows.example.com` **in a browser**. Cloudflare's bot check answers `curl` with `403` and `cf-mitigated: challenge`, and that response is not from AwaitStep. Sign in, then open **Audit log** and confirm the sign-in shows your public address, not `172.x.0.x` and not a Cloudflare address. The audit log hides the last part, so it shows `203.0.113.x` for IPv4 and the first three groups and `::x` for IPv6. The test showed both an IPv4 address and an IPv6 one.

If your Mac says the name does not exist right after you created the record, it may have cached the miss. Flush it:

```bash
sudo dscacheutil -flushcache; sudo killall -HUP mDNSResponder
```
