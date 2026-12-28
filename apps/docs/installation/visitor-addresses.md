---
title: Visitor addresses
---

# Visitor addresses

AwaitStep rate-limits by client address and records it on sessions and in the audit log. A proxy in front of it has to tell AwaitStep who the client is, and has to **prove** it is the proxy. An address can't prove that: workflow code run for test sessions reaches the API from the same host and Docker network as a proxy would.

## How AwaitStep learns the address

```mermaid
sequenceDiagram
  participant V as Visitor<br/>203.0.113.7
  participant P as Proxy
  participant A as AwaitStep
  Note over V,A: Your own proxy (Caddy, nginx): TRUSTED_PROXY_SECRET
  V->>P: X-Forwarded-For: 198.51.100.9 (made up)
  P->>A: X-AwaitStep-Proxy: the secret<br/>X-AwaitStep-Client: 203.0.113.7
  Note right of A: Secret matches, so 203.0.113.7
  Note over V,A: A CDN in front of that proxy: TRUSTED_CLIENT_IP_HEADER=CF-Connecting-IP
  P->>A: X-AwaitStep-Proxy: the secret<br/>CF-Connecting-IP: 203.0.113.7
  Note right of A: Secret matches, so the header's 203.0.113.7
  Note over V,A: A request without the secret
  V->>A: X-AwaitStep-Client: 198.51.100.9
  Note right of A: Ignored, keyed on its own connection<br/>(unless TRUSTED_PROXY_HOPS is set)
  Note over V,A: Platform without address ranges (Railway, Render): TRUSTED_PROXY_HOPS=1
  V->>P: X-Forwarded-For: 198.51.100.9 (made up)
  P->>A: X-Forwarded-For: 198.51.100.9, 203.0.113.7
  Note right of A: Last entry, so 203.0.113.7
  Note over V,A: Balancer with published ranges: TRUSTED_PROXIES
  V->>P: X-Forwarded-For: 198.51.100.9 (made up)
  P->>A: from an address in the ranges<br/>X-Forwarded-For: 198.51.100.9, 203.0.113.7
  Note right of A: From the right, first entry outside the ranges, so 203.0.113.7
```

### Your own proxy: `TRUSTED_PROXY_SECRET`

1. Generate a secret with `openssl rand -hex 32` and put it in AwaitStep's `.env` as `TRUSTED_PROXY_SECRET`.
2. Give the same value to the proxy. The configurations on [Reverse proxy](./reverse-proxy) send it as `X-AwaitStep-Proxy` and name the client in `X-AwaitStep-Client`. The [install script](../getting-started/quickstart) does all of this for you.

A request without the secret (a client reaching port `8080` directly, workflow code on the host) is keyed on its own connection, whatever headers it sends, unless `TRUSTED_PROXY_HOPS` is set (below).

::: warning Without the secret, everyone shares one limit
Without `TRUSTED_PROXY_SECRET`, AwaitStep cannot tell who is behind the proxy. Every user then shares the proxy's address and its rate limits. The startup log warns about it, and so does the first request that arrives with an `X-Forwarded-For` it had to ignore.
:::

::: warning Upgrading from an earlier release
Earlier releases believed `X-Forwarded-For` from anyone. They no longer do: after upgrading, a deployment behind a proxy keeps working, but every user shares one set of rate limits until the proxy sends the secret. Add `TRUSTED_PROXY_SECRET` to `.env`, add the `X-AwaitStep-Proxy` / `X-AwaitStep-Client` lines from [Reverse proxy](./reverse-proxy#configure-the-proxy) to your proxy configuration, and restart both. Do not re-run the install script for this. It stops when it finds the existing `.env`, and a fresh install makes a new `TOKEN_ENCRYPTION_KEY` that cannot decrypt stored credentials.
:::

### Managed platforms: `TRUSTED_PROXY_HOPS` or `TRUSTED_PROXIES`

Managed platforms have load balancers that cannot add a header. There are two settings for them, and AwaitStep refuses to start with both. A malformed value stops AwaitStep at startup rather than being ignored.

| Setting                | For                                                        | What AwaitStep believes                                                                                                        |
| ---------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `TRUSTED_PROXY_HOPS=1` | Platforms that publish no address ranges (Railway, Render) | The last entry of `X-Forwarded-For`, the one the platform's proxy wrote. Whatever a client wrote to the left of it is ignored. |
| `TRUSTED_PROXIES`      | Platforms that publish their balancer's range (CIDR)       | `X-Forwarded-For`, from connections in that range.                                                                             |

With `TRUSTED_PROXY_HOPS`:

- If a request arrives with no entry, it counts toward one shared limit.
- Connections from AwaitStep's own machine, where test-session workflow code runs, are never counted this way.
- If the audit log shows the same address for every sign-in, a second proxy may be appending too: try `2`, then run the [check](#check-that-visitors-can-t-pick-their-own-address). If it fails with `2`, go back to `1`.

::: danger Only when the platform's proxy is the only way in
With `TRUSTED_PROXY_HOPS`, anything else that can reach the port directly (on Railway, another service over `*.railway.internal`; on Render, your other services on the private network) can name any client it likes. With `TRUSTED_PROXIES`, never include loopback or the network AwaitStep itself runs on: workflow code could then name any client it likes.
:::

DigitalOcean App Platform fits neither: its `X-Forwarded-For` names its own ingress, not the visitor. Leave both unset there; every visitor then shares one limit (see [DigitalOcean](./platforms/digitalocean#visitor-addresses)).

### A CDN in front

Some proxies cannot work out the visitor themselves. Coolify's Traefik, for one, sets `X-Real-IP` to whatever connected (Cloudflare's edge, when Cloudflare proxies the domain) and passes `CF-Connecting-IP` on unchanged. Only Cloudflare knows the visitor, and it overwrites that header on every request to your domain.

Set `TRUSTED_CLIENT_IP_HEADER=CF-Connecting-IP` on AwaitStep, and keep `TRUSTED_PROXY_SECRET` and the proxy's proof as they are. When a request proves itself and the proxy names no client in `X-AwaitStep-Client`, AwaitStep reads that header before `X-Real-IP` and `X-Forwarded-For`. A proxy that names the client itself, such as Caddy, is still believed over the header. Without the proof the header is ignored like any other claim, so a visitor reaching the API directly cannot name an address with it.

| Setting                    | Value              | What AwaitStep believes                                                    |
| -------------------------- | ------------------ | -------------------------------------------------------------------------- |
| `TRUSTED_CLIENT_IP_HEADER` | `CF-Connecting-IP` | The header, from a request that proved itself with `TRUSTED_PROXY_SECRET`. |

Only turn this on when Cloudflare is the only way to your proxy: a [Cloudflare Tunnel](#cloudflare-tunnel) with the proxy's ports closed to the public, or [Authenticated Origin Pulls](https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/) with your own certificate for the domain and the proxy set to require it. Cloudflare's shared certificate is presented for every Cloudflare account, and turning Authenticated Origin Pulls on in Cloudflare alone checks nothing. A client that reaches the proxy directly can send the header itself and the proxy passes it on; only Cloudflare replaces it. That includes code on the same server, such as another container on the proxy's network: it can reach the proxy without Cloudflare and name any address.

Cloudflare sets `CF-Connecting-IP` to `2a06:98c0:3600::103` when a Worker calls the internet. AwaitStep does not take that value from the header: it reads the proxy's own headers instead, as when the header is missing.

`CF-Connecting-IP` is the only value accepted: Cloudflare overwrites it on every request. Any other value, such as `True-Client-IP`, which Cloudflare can pass on from the visitor, stops AwaitStep at startup.

::: danger Don't add `TRUSTED_PROXY_HOPS`
Hops trust whoever connects, so another container on the Docker network can name any address. The setting above needs the proxy's proof, not a hop count: leave hops unset.
:::

The [Coolify](./platforms/coolify#behind-cloudflare) page has the setup for Coolify behind Cloudflare.

## Check that visitors can't pick their own address

Seeing your real address in the audit log proves the address is read; it doesn't prove a forged one is ignored.

1. **See your address.** Sign in from another network, such as a phone on mobile data, then open **Audit log** in the organization sidebar. The sign-in shows your public address, not one starting `172.` and not a Cloudflare address. The audit log hides the last part: `203.0.113.x` for IPv4, the first three groups and `::x` for IPv6.

   ![Audit log listing a sign-in with the address 203.0.113.x](/images/installation/audit-log-address.png)

2. **Try to forge one.** Sign-in links are limited to 5 a minute per address, so send 6, each claiming a different address. Use an email address you own, since each request that gets through sends a link:

   ```sh
   for i in 1 2 3 4 5 6; do
     curl -s -o /dev/null -w '%{http_code}\n' -X POST https://workflows.example.com/api/auth/sign-in/magic-link \
       -H 'Content-Type: application/json' -H 'Origin: https://workflows.example.com' \
       -H "X-Forwarded-For: 198.51.100.$i" -H "X-Real-IP: 198.51.100.$i" \
       -d '{"email":"you@example.com"}'
   done
   ```

   **Check:** the sixth line is `429`. Six `200`s mean visitors can choose the address they're limited by: change the setting until the check passes.

   Behind Cloudflare's proxy, `curl` usually gets Cloudflare's bot challenge (`403` with `cf-mitigated: challenge`), not AwaitStep, so this check can't run from outside. There, check instead that the server can't be reached around Cloudflare (the `curl --resolve` check on the [Coolify](./platforms/coolify#behind-cloudflare) page works for any proxy): Cloudflare replaces a `CF-Connecting-IP` a visitor sends, so the origin being closed is what keeps visitors from picking their address.

::: info Limits are counted in memory
The limits are counted in memory, per process. They reset when the container restarts and are not shared between instances. That is fine for the single instance this guide sets up. Several instances would need a shared store.
:::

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

```txt
{
  servers {
    trusted_proxies static <the ranges from both lists, separated by spaces>
    client_ip_headers CF-Connecting-IP
  }
}
```

The [install script](../getting-started/quickstart) writes this for you when you give it a domain and answer no to Caddy-managed SSL: it fetches the ranges and puts them in the Caddyfile. With Caddy-managed SSL behind Cloudflare, add the block by hand.

With a proxy that cannot resolve the client itself, such as Coolify's Traefik, use [`TRUSTED_CLIENT_IP_HEADER`](#a-cdn-in-front) instead of `client_ip_headers`.

::: danger Keep the hop from Cloudflare to your server safe

- Set Cloudflare's SSL mode to **Full (strict)**, with Caddy managing the certificate, or use a [Cloudflare Tunnel](#cloudflare-tunnel). Never use **Flexible**: the hop from Cloudflare to your server is then plain HTTP. The install script's no-SSL mode is Flexible, so use it only for a test.
- Without a tunnel, allow ports 80 and 443 only from Cloudflare's ranges in your firewall. Otherwise anyone can reach the server directly, around Cloudflare.
- Also make sure that requests come through your own domain. Every Cloudflare account shares those ranges, so someone else's account could still send a made-up visitor address. Use a [Cloudflare Tunnel](#cloudflare-tunnel), or [Authenticated Origin Pulls](https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/) with your own certificate for the domain and Caddy set to require it. Cloudflare's shared certificate is not enough, because every account presents it.

:::

Anyone who can reach the instance can sign up and create an organization. If it is not meant for everyone, put it behind [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/), a firewall or a VPN.

## Cloudflare Tunnel

A Cloudflare Tunnel connects out from your server to Cloudflare, so you open no ports and need no certificate. Cloudflare serves your domain over HTTPS and sends the requests to Caddy through the tunnel. This setup was tested with a real domain over IPv4 and IPv6.

::: warning The tunnel makes your instance public
Anyone who can reach it can sign up and create an organization. For a private instance, put [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/) in front of the hostname.
:::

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
    image: ghcr.io/awaitstep/awaitstep:latest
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

Caddy publishes no port, so the tunnel, and with it Cloudflare Access, is the only way in.

**Check:** from the server itself, this prints `{"status":"ok","runtime":"node"}`:

```bash
docker compose exec caddy wget -qO- http://localhost/api/health
```

::: tip "Pool overlaps with other one"
If `172.30.0.0/24` clashes with another Docker network on your host, `docker compose up` fails with "Pool overlaps with other one". Pick another private subnet and change it in all three places: the `subnet`, the `ipv4_address` and the `trusted_proxies` line.
:::

### 3. Check it

Open `https://workflows.example.com` **in a browser**. Cloudflare's bot check answers `curl` with `403` and `cf-mitigated: challenge`, and that response is not from AwaitStep. Sign in, then open **Audit log** and confirm the sign-in shows your public address, not `172.x.0.x` and not a Cloudflare address. The audit log hides the last part, so it shows `203.0.113.x` for IPv4 and the first three groups and `::x` for IPv6. The test showed both an IPv4 address and an IPv6 one.

If your Mac says the name does not exist right after you created the record, it may have cached the miss. Flush it:

```bash
sudo dscacheutil -flushcache; sudo killall -HUP mDNSResponder
```
