#!/usr/bin/env bash
set -euo pipefail

echo "AwaitStep — Docker Install"
echo "=========================="
echo ""

# Check prerequisites
if ! command -v docker &>/dev/null; then
  echo "Error: Docker is not installed. Install it from https://docs.docker.com/get-docker/"
  exit 1
fi

if ! docker compose version &>/dev/null; then
  echo "Error: Docker Compose is not available. Install it from https://docs.docker.com/compose/install/"
  exit 1
fi

# A second run would write new secrets over the old ones, and credentials
# stored with the old TOKEN_ENCRYPTION_KEY could never be decrypted again.
for existing in .env docker-compose.yml Caddyfile; do
  if [ -e "${existing}" ]; then
    echo "Error: ${existing} already exists in this folder."
    echo "Running the install again would replace the secrets, and stored credentials"
    echo "could no longer be decrypted. Move .env, docker-compose.yml and Caddyfile"
    echo "away first, or run the script in a new folder."
    exit 1
  fi
done

# Detect public IP for default URL. Anything that is not an IPv4 address
# (a failed lookup, an error page) falls back to localhost.
IPV4_RE='^[0-9]{1,3}(\.[0-9]{1,3}){3}$'
IPV6_RE='^\[[0-9a-f:.]+\]$'
DEFAULT_IP=$(curl -s -4 --max-time 3 ifconfig.me 2>/dev/null || true)
if ! [[ "${DEFAULT_IP}" =~ ${IPV4_RE} ]]; then
  DEFAULT_IP=$(hostname -I 2>/dev/null | awk '{print $1}' || true)
fi
if ! [[ "${DEFAULT_IP}" =~ ${IPV4_RE} ]]; then
  DEFAULT_IP="localhost"
fi

echo "Configure your AwaitStep instance:"
echo ""

# Instance owner — the address that owns the install, written to
# INSTANCE_OWNER_EMAIL. Without it the first account to sign up becomes the
# owner, so on a public address a stranger could get there first.
INSTANCE_OWNER_EMAIL=""
while [ -z "${INSTANCE_OWNER_EMAIL}" ]; do
  read -rp "Owner's email address (they become the instance owner when they sign in): " INSTANCE_OWNER_EMAIL
  case "${INSTANCE_OWNER_EMAIL}" in
    *"@"*) ;;
    *)
      echo "Enter an email address, for example you@example.com"
      INSTANCE_OWNER_EMAIL=""
      ;;
  esac
done

# Public URL — what users type in their browser. It becomes BETTER_AUTH_URL,
# and sign-in only accepts requests from exactly that origin, so it is
# checked here rather than written as typed.
read -rp "Public URL (include https:// if using SSL) [http://${DEFAULT_IP}:8080]: " APP_URL
APP_URL="${APP_URL:-http://${DEFAULT_IP}:8080}"
APP_URL="${APP_URL%/}"
# Scheme and host are case-insensitive; the origin is compared as lowercase.
APP_URL=$(printf '%s' "${APP_URL}" | tr '[:upper:]' '[:lower:]')

case "${APP_URL}" in
  http://* | https://*) ;;
  *)
    echo "Error: the URL must start with http:// or https://, for example http://localhost:8080"
    exit 1
    ;;
esac

URL_SCHEME="${APP_URL%%://*}"
URL_REST="${APP_URL#*://}"
URL_HOSTPORT="${URL_REST%%/*}"
if [ "${URL_HOSTPORT}" != "${URL_REST}" ]; then
  echo "Error: enter only the address, without a path, for example https://workflows.example.com"
  exit 1
fi
URL_PORT=""
case "${URL_HOSTPORT}" in
  \[*)
    # [IPv6]:port
    URL_HOST="${URL_HOSTPORT%%]*}]"
    URL_AFTER="${URL_HOSTPORT#*]}"
    if [ -n "${URL_AFTER}" ]; then
      URL_PORT="${URL_AFTER#:}"
    fi
    ;;
  *:*)
    URL_HOST="${URL_HOSTPORT%%:*}"
    URL_PORT="${URL_HOSTPORT#*:}"
    ;;
  *)
    URL_HOST="${URL_HOSTPORT}"
    ;;
esac
if ! [[ "${URL_HOST}" =~ ^[a-z0-9.-]+$ || "${URL_HOST}" =~ ${IPV6_RE} ]]; then
  echo "Error: ${URL_HOST} is not a host name or IP address"
  exit 1
fi
if [ -z "${URL_HOST}" ] || { [ -n "${URL_PORT}" ] && ! [[ "${URL_PORT}" =~ ^[0-9]{1,5}$ ]]; }; then
  echo "Error: could not read a host and port from ${APP_URL}"
  exit 1
fi

# localhost and IP addresses are not domains: they take the port-only branch
# below, with no SSL and no Cloudflare ranges. Only a real IPv4 or [IPv6]
# address counts as an IP, so 1password.example.com is a domain.
IS_DOMAIN=true
if [ "${URL_HOST}" = "localhost" ] \
  || [[ "${URL_HOST}" =~ ${IPV4_RE} ]] \
  || [[ "${URL_HOST}" =~ ${IPV6_RE} ]]; then
  IS_DOMAIN=false
fi

DOMAIN=""
if [ "${IS_DOMAIN}" = "true" ]; then
  DOMAIN="${URL_HOST}"
  # Caddy serves a domain on 80 (and 443 with SSL), so a port in the URL
  # would never match what people reach.
  if [ -n "${URL_PORT}" ]; then
    echo "Error: leave the port off a domain URL. Caddy serves it on port 80, and 443 with SSL."
    exit 1
  fi
elif [ "${URL_SCHEME}" = "https" ]; then
  # No certificate is made for localhost or an IP: Caddy serves plain HTTP.
  echo "Error: for localhost or an IP address, use http://. AwaitStep is served over plain HTTP there."
  exit 1
fi

# SSL — only ask for domains
MANAGE_SSL=false
if [ "${IS_DOMAIN}" = "true" ]; then
  echo ""
  read -rp "Manage SSL certificate with Caddy (Let's Encrypt)? [y/N]: " SSL_INPUT
  if [ "${SSL_INPUT}" = "y" ] || [ "${SSL_INPUT}" = "Y" ]; then
    MANAGE_SSL=true
  fi
fi

# Port — only ask for IP mode. The default is the URL's own port, and the
# URL is rebuilt from the answer so BETTER_AUTH_URL matches what Caddy serves.
PORT="8080"
if [ "${IS_DOMAIN}" = "false" ]; then
  DEFAULT_PORT="${URL_PORT:-80}"
  read -rp "Port [${DEFAULT_PORT}]: " PORT
  PORT="${PORT:-${DEFAULT_PORT}}"
  if ! [[ "${PORT}" =~ ^[0-9]{1,5}$ ]] || [ "${PORT}" -lt 1 ] || [ "${PORT}" -gt 65535 ]; then
    echo "Error: the port must be a number from 1 to 65535"
    exit 1
  fi
  if [ "${PORT}" = "80" ]; then
    APP_URL="http://${URL_HOST}"
  else
    APP_URL="http://${URL_HOST}:${PORT}"
  fi
fi

# Database
echo ""
echo "Database: SQLite (default, stored in Docker volume) or Postgres"
# Values that hold secrets are read without echoing them to the screen.
read -rsp "Postgres URL (leave empty for SQLite, not shown): " DATABASE_URL
echo ""

# Email (Resend)
echo ""
read -rsp "Resend API key (for magic link emails, optional, not shown): " RESEND_API_KEY
echo ""

# OAuth providers
echo ""
echo "OAuth providers (optional, press Enter to skip):"
read -rp "  GitHub Client ID: " GITHUB_CLIENT_ID
read -rsp "  GitHub Client Secret (not shown): " GITHUB_CLIENT_SECRET
echo ""
read -rp "  Google Client ID: " GOOGLE_CLIENT_ID
read -rsp "  Google Client Secret (not shown): " GOOGLE_CLIENT_SECRET
echo ""

# .env values are written single-quoted, so Compose takes them literally ($, #
# and spaces included). A single quote cannot be written inside one, and a
# trailing backslash would escape the closing quote and swallow the next line.
for name in INSTANCE_OWNER_EMAIL DATABASE_URL RESEND_API_KEY GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET; do
  case "${!name}" in
    *"'"*)
      echo "Error: ${name} contains a single quote ('), which .env cannot hold. Nothing was written."
      exit 1
      ;;
    *"\\")
      echo "Error: ${name} ends with a backslash (\\), which .env cannot hold. Nothing was written."
      exit 1
      ;;
  esac
done

# Behind Cloudflare (a domain without Caddy-managed SSL): Caddy's peer is a
# Cloudflare edge, so {client_ip} reads CF-Connecting-IP — believed only from
# Cloudflare's published ranges, fetched now rather than hardcoded. Fetched
# before anything is written, so a bad response leaves the folder empty.
CF_GLOBAL=""
if [ "${IS_DOMAIN}" = "true" ] && [ "${MANAGE_SSL}" = "false" ]; then
  CIDR4_RE='^[0-9]{1,3}(\.[0-9]{1,3}){3}/[0-9]{1,2}$'
  CIDR6_RE='^[0-9a-fA-F:]+/[0-9]{1,3}$'
  if CF_RANGES=$( (curl -fsSL https://www.cloudflare.com/ips-v4 && echo && curl -fsSL https://www.cloudflare.com/ips-v6) 2>/dev/null | tr '\n' ' ') && [ -n "${CF_RANGES// /}" ]; then
    # Each range lands in trusted_proxies, so anything that is not a CIDR
    # (an error page, a captive portal) stops the install.
    read -ra CF_LIST <<<"${CF_RANGES}"
    for range in "${CF_LIST[@]}"; do
      if ! [[ "${range}" =~ ${CIDR4_RE} || "${range}" =~ ${CIDR6_RE} ]]; then
        echo "Error: Cloudflare's IP list contained \"${range}\", which is not an IP range."
        echo "Nothing was written. Try again, or set the ranges by hand:"
        echo "https://docs.awaitstep.dev/installation/visitor-addresses#behind-cloudflare"
        exit 1
      fi
    done
    CF_RANGES="${CF_LIST[*]}"
    CF_GLOBAL="{
  servers {
    trusted_proxies static ${CF_RANGES}
    client_ip_headers CF-Connecting-IP
  }
}
"
  else
    echo "Warning: could not fetch Cloudflare's IP ranges; every visitor will be"
    echo "keyed on a Cloudflare edge address and share its rate limits. See"
    echo "https://docs.awaitstep.dev/installation/visitor-addresses#behind-cloudflare to configure them."
  fi
fi

# Generate secrets
TOKEN_ENCRYPTION_KEY=$(openssl rand -hex 32)
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
# Caddy proves it is the trusted proxy with this; nothing else may name the client.
TRUSTED_PROXY_SECRET=$(openssl rand -hex 32)

# Write .env — readable by its owner only: it holds the secrets. The mode is
# set before anything is written, so the secrets are never readable by others.
touch .env
chmod 600 .env
cat > .env <<EOF
PORT=8080
WEB_PORT=3000
TOKEN_ENCRYPTION_KEY=${TOKEN_ENCRYPTION_KEY}
BETTER_AUTH_SECRET=${BETTER_AUTH_SECRET}
TRUSTED_PROXY_SECRET=${TRUSTED_PROXY_SECRET}
BETTER_AUTH_URL=${APP_URL}
INSTANCE_OWNER_EMAIL='${INSTANCE_OWNER_EMAIL}'
DATABASE_URL='${DATABASE_URL}'
RESEND_API_KEY='${RESEND_API_KEY}'
GITHUB_CLIENT_ID='${GITHUB_CLIENT_ID}'
GITHUB_CLIENT_SECRET='${GITHUB_CLIENT_SECRET}'
GOOGLE_CLIENT_ID='${GOOGLE_CLIENT_ID}'
GOOGLE_CLIENT_SECRET='${GOOGLE_CLIENT_SECRET}'
EOF

echo ""
echo "Generated .env"

AWAITSTEP_IMAGE="ghcr.io/awaitstep/awaitstep:latest"

# Every hop to AwaitStep proves itself with the secret and names the client.
# {$TRUSTED_PROXY_SECRET} is read by Caddy from its environment at load time,
# so the secret lives only in .env.
PROXY_HEADERS='      header_up X-AwaitStep-Proxy {$TRUSTED_PROXY_SECRET}
      header_up X-AwaitStep-Client {client_ip}'

# ── Caddyfile + docker-compose.yml ──

if [ "${MANAGE_SSL}" = "true" ]; then
  # Caddy manages SSL with Let's Encrypt
  cat > Caddyfile <<CADDYFILE
${DOMAIN} {
  handle /api/* {
    reverse_proxy awaitstep:8080 {
${PROXY_HEADERS}
    }
  }
  handle {
    reverse_proxy awaitstep:3000 {
${PROXY_HEADERS}
    }
  }
}
CADDYFILE

  cat > docker-compose.yml <<COMPOSE
services:
  awaitstep:
    image: ${AWAITSTEP_IMAGE}
    container_name: awaitstep
    restart: unless-stopped
    expose:
      - "8080"
      - "3000"
    volumes:
      - awaitstep-data:/app/data
    env_file: .env
    healthcheck:
      test: ["CMD", "curl", "-fsS", "http://localhost:8080/api/health"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 10s

  caddy:
    image: caddy:2-alpine
    container_name: awaitstep-caddy
    restart: unless-stopped
    environment:
      TRUSTED_PROXY_SECRET: \${TRUSTED_PROXY_SECRET}
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy-data:/data
      - caddy-config:/config

volumes:
  awaitstep-data:
    driver: local
  caddy-data:
    driver: local
  caddy-config:
    driver: local
COMPOSE

  echo "Generated docker-compose.yml with Caddy (SSL)"

elif [ "${IS_DOMAIN}" = "true" ]; then
  # Domain but no SSL (behind Cloudflare): CF_GLOBAL was built above.
  cat > Caddyfile <<CADDYFILE
${CF_GLOBAL}:80 {
  handle /api/* {
    reverse_proxy awaitstep:8080 {
${PROXY_HEADERS}
    }
  }
  handle {
    reverse_proxy awaitstep:3000 {
${PROXY_HEADERS}
    }
  }
}
CADDYFILE

  cat > docker-compose.yml <<COMPOSE
services:
  awaitstep:
    image: ${AWAITSTEP_IMAGE}
    container_name: awaitstep
    restart: unless-stopped
    expose:
      - "8080"
      - "3000"
    volumes:
      - awaitstep-data:/app/data
    env_file: .env
    healthcheck:
      test: ["CMD", "curl", "-fsS", "http://localhost:8080/api/health"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 10s

  caddy:
    image: caddy:2-alpine
    container_name: awaitstep-caddy
    restart: unless-stopped
    environment:
      TRUSTED_PROXY_SECRET: \${TRUSTED_PROXY_SECRET}
    ports:
      - "80:80"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro

volumes:
  awaitstep-data:
    driver: local
COMPOSE

  echo "Generated docker-compose.yml with Caddy"

else
  # IP mode
  cat > Caddyfile <<CADDYFILE
:${PORT} {
  handle /api/* {
    reverse_proxy awaitstep:8080 {
${PROXY_HEADERS}
    }
  }
  handle {
    reverse_proxy awaitstep:3000 {
${PROXY_HEADERS}
    }
  }
}
CADDYFILE

  cat > docker-compose.yml <<COMPOSE
services:
  awaitstep:
    image: ${AWAITSTEP_IMAGE}
    container_name: awaitstep
    restart: unless-stopped
    expose:
      - "8080"
      - "3000"
    volumes:
      - awaitstep-data:/app/data
    env_file: .env
    healthcheck:
      test: ["CMD", "curl", "-fsS", "http://localhost:8080/api/health"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 10s

  caddy:
    image: caddy:2-alpine
    container_name: awaitstep-caddy
    restart: unless-stopped
    environment:
      TRUSTED_PROXY_SECRET: \${TRUSTED_PROXY_SECRET}
    ports:
      - "${PORT}:${PORT}"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro

volumes:
  awaitstep-data:
    driver: local
COMPOSE

  echo "Generated docker-compose.yml with Caddy"
fi

echo ""

# Pull and start
echo "Pulling image and starting AwaitStep..."
docker compose pull
docker compose up -d

echo ""
echo "AwaitStep is running at ${APP_URL}"
echo ""
echo "Commands:"
echo "  docker compose logs -f    View logs"
echo "  docker compose down       Stop"
echo "  docker compose up -d      Start"
echo "  Edit .env and restart to change configuration"
if [ "${IS_DOMAIN}" = "true" ] && [ "${MANAGE_SSL}" = "false" ]; then
  echo ""
  echo "Warning: Caddy serves plain HTTP on port 80, so the hop from Cloudflare to this"
  echo "server is not encrypted (Cloudflare's Flexible SSL)."
  echo "  - For anything beyond a test, use Caddy-managed SSL (answer y) with"
  echo "    Cloudflare's Full (strict) mode, or a Cloudflare Tunnel."
  echo "  - Allow port 80 only from Cloudflare's IP ranges, so nobody can reach this"
  echo "    server around Cloudflare."
  echo "  - Use a Cloudflare Tunnel if you can. Every Cloudflare account shares those"
  echo "    ranges, so another account could still send a made-up visitor address."
  echo "  See https://docs.awaitstep.dev/installation/visitor-addresses#behind-cloudflare"
fi
if [ "${MANAGE_SSL}" = "true" ]; then
  echo ""
  echo "Caddy will automatically provision an SSL certificate for ${DOMAIN}."
  echo "Make sure ports 80 and 443 are open and DNS points to this server."
fi
