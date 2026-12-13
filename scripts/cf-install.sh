#!/usr/bin/env bash
# Installs AwaitStep on your Cloudflare account: a D1 database, the API Worker
# (with its deploy sandbox container) and the web Worker. Safe to re-run: it
# finds the existing database, never replaces the encryption key, and writes
# only gitignored files (apps/*/wrangler.json).
set -euo pipefail

echo "AwaitStep — Cloudflare Workers Install"
echo "======================================="
echo ""

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
API_DIR="$ROOT_DIR/apps/api"
WEB_DIR="$ROOT_DIR/apps/web"

if [ ! -f "$API_DIR/wrangler.jsonc" ] || [ ! -f "$WEB_DIR/wrangler.jsonc" ]; then
  echo "Error: run this from a checkout of the AwaitStep repository: ./scripts/cf-install.sh"
  exit 1
fi

# ── Prerequisites ──────────────────────────────────────

for tool in node pnpm openssl docker; do
  if ! command -v "$tool" &>/dev/null; then
    echo "Error: $tool is not installed."
    [ "$tool" = "pnpm" ] && echo "Enable it with: corepack enable"
    [ "$tool" = "docker" ] && echo "The API Worker's deploy sandbox is a container image built locally."
    exit 1
  fi
done
if ! docker info &>/dev/null; then
  echo "Error: Docker is not running. Start it and run this again."
  exit 1
fi

echo "Installing dependencies..."
cd "$ROOT_DIR"
pnpm install --frozen-lockfile
wrangler() { pnpm --dir "$API_DIR" exec wrangler "$@"; }

if ! wrangler whoami &>/dev/null; then
  echo "Error: not logged in to Cloudflare. Run: pnpm --dir apps/api exec wrangler login"
  exit 1
fi
echo ""

# ── Configuration prompts ──────────────────────────────

echo "Configure your AwaitStep instance:"
echo ""
read -rp "Worker name prefix [awaitstep]: " WORKER_PREFIX
WORKER_PREFIX="${WORKER_PREFIX:-awaitstep}"
if ! [[ "$WORKER_PREFIX" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]]; then
  echo "Error: use lowercase letters, digits and dashes."
  exit 1
fi

read -rp "Custom domain for the dashboard (e.g. app.example.com; Enter for workers.dev): " CUSTOM_DOMAIN

# Without it the first account to sign up owns the install, and the address
# is public from the first deploy.
OWNER_EMAIL=""
while [ -z "$OWNER_EMAIL" ]; do
  read -rp "Your email address (becomes the instance owner when you sign in): " OWNER_EMAIL
done

echo ""
echo "Email sign-in links need Resend (optional, press Enter to skip):"
read -rsp "  Resend API key: " RESEND_API_KEY
echo ""
RESEND_FROM_EMAIL=""
if [ -n "$RESEND_API_KEY" ]; then
  while [ -z "$RESEND_FROM_EMAIL" ]; do
    read -rp "  Sender address, on a domain verified in Resend: " RESEND_FROM_EMAIL
  done
fi

echo ""
echo "OAuth providers (optional, press Enter to skip):"
read -rp "  GitHub Client ID: " GITHUB_CLIENT_ID
GITHUB_CLIENT_SECRET=""
if [ -n "$GITHUB_CLIENT_ID" ]; then read -rsp "  GitHub Client Secret: " GITHUB_CLIENT_SECRET; echo ""; fi
read -rp "  Google Client ID: " GOOGLE_CLIENT_ID
GOOGLE_CLIENT_SECRET=""
if [ -n "$GOOGLE_CLIENT_ID" ]; then read -rsp "  Google Client Secret: " GOOGLE_CLIENT_SECRET; echo ""; fi
echo ""

API_NAME="${WORKER_PREFIX}-api"
WEB_NAME="${WORKER_PREFIX}-web"
DB_NAME="${WORKER_PREFIX}"

# ── D1 database ────────────────────────────────────────

d1_id() {
  wrangler d1 list --json 2>/dev/null | node -e '
    let input = ""
    process.stdin.on("data", (chunk) => (input += chunk))
    process.stdin.on("end", () => {
      const found = JSON.parse(input).find((db) => db.name === process.argv[1])
      if (found) console.log(found.uuid)
    })' "$DB_NAME"
}

echo "Finding or creating the D1 database ${DB_NAME}..."
D1_ID="$(d1_id)"
if [ -z "$D1_ID" ]; then
  wrangler d1 create "$DB_NAME" >/dev/null
  D1_ID="$(d1_id)"
fi
if [ -z "$D1_ID" ]; then
  echo "Error: could not create or find the D1 database ${DB_NAME}."
  exit 1
fi
echo "D1 database: ${DB_NAME} (${D1_ID})"
echo ""

# ── Configs, build, migrations ─────────────────────────

# Writes apps/api/wrangler.json and apps/web/wrangler.json (gitignored).
patch_configs() {
  CF_D1_DATABASE_ID="$D1_ID" \
    CF_API_WORKER_NAME="$API_NAME" \
    CF_WEB_WORKER_NAME="$WEB_NAME" \
    CF_WEB_CUSTOM_DOMAIN="$CUSTOM_DOMAIN" \
    CF_PUBLIC_URL="${1:-}" \
    node "$ROOT_DIR/scripts/patch-wrangler-config.mjs" >/dev/null
}

PUBLIC_URL=""
if [ -n "$CUSTOM_DOMAIN" ]; then
  PUBLIC_URL="https://${CUSTOM_DOMAIN}"
elif [ -f "$API_DIR/wrangler.json" ]; then
  # A re-run: the address an earlier run found, so the API deploys once, with it.
  PUBLIC_URL="$(node -e '
    const vars = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).vars ?? {}
    const url = vars.BETTER_AUTH_URL ?? ""
    if (url.startsWith(`https://${process.argv[2]}.`)) console.log(url)' "$API_DIR/wrangler.json" "$WEB_NAME")"
fi
patch_configs "$PUBLIC_URL"

echo "Building..."
pnpm build
echo ""

echo "Applying database migrations..."
# By binding: DB holds the app's tables, INSTANCE_DB the install's own (same database).
wrangler d1 migrations apply DB --remote --config "$API_DIR/wrangler.json"
wrangler d1 migrations apply INSTANCE_DB --remote --config "$API_DIR/wrangler.json"
echo ""

# ── Deploy ─────────────────────────────────────────────

WEB_LOG="$(mktemp)"
trap 'rm -f "$WEB_LOG"' EXIT

deploy_api() {
  echo "Deploying the API Worker (builds the sandbox image with Docker)..."
  wrangler deploy --config "$API_DIR/wrangler.json"
  echo ""
}

deploy_web() {
  echo "Deploying the web Worker..."
  (cd "$WEB_DIR" && BUILD_TARGET=cf pnpm exec vite build >/dev/null)
  wrangler deploy --config "$WEB_DIR/dist/server/wrangler.json" | tee "$WEB_LOG"
  echo ""
}

deploy_api
deploy_web

if [ -z "$PUBLIC_URL" ]; then
  # First run: the web Worker's workers.dev address, as wrangler printed it.
  PUBLIC_URL="$(grep -oE "https://${WEB_NAME}\.[a-z0-9-]+\.workers\.dev" "$WEB_LOG" | head -1 || true)"
  if [ -z "$PUBLIC_URL" ]; then
    echo "Could not read the web Worker's address from wrangler's output."
    read -rp "Enter it (https://${WEB_NAME}.<your-subdomain>.workers.dev): " PUBLIC_URL
    PUBLIC_URL="${PUBLIC_URL%/}"
  fi
  # Sign-in links and callbacks are built on this address: deploy the API with it.
  patch_configs "$PUBLIC_URL"
  deploy_api
fi

# ── Secrets ────────────────────────────────────────────

# A list that can't be read must stop the run: taking it as "no secrets" would
# put a new TOKEN_ENCRYPTION_KEY and make every stored credential unreadable.
if ! EXISTING_SECRETS="$(wrangler secret list --name "$API_NAME")"; then
  echo "Error: could not list the API Worker's secrets. Nothing was changed; run the script again."
  exit 1
fi
has_secret() { grep -q "\"$1\"" <<<"$EXISTING_SECRETS"; }
put_secret() { printf '%s' "$2" | wrangler secret put "$1" --name "$API_NAME" >/dev/null; }

echo "Setting API Worker secrets..."
# Never replaced on a re-run: a new TOKEN_ENCRYPTION_KEY cannot decrypt stored credentials.
has_secret TOKEN_ENCRYPTION_KEY || put_secret TOKEN_ENCRYPTION_KEY "$(openssl rand -hex 32)"
# Before BETTER_AUTH_SECRET: the Worker won't start without that one, so no
# one can sign up before the owner is named.
put_secret INSTANCE_OWNER_EMAIL "$OWNER_EMAIL"
has_secret BETTER_AUTH_SECRET || put_secret BETTER_AUTH_SECRET "$(openssl rand -hex 32)"
put_secret CORS_ORIGIN "$PUBLIC_URL"
if [ -n "$RESEND_API_KEY" ]; then
  put_secret RESEND_API_KEY "$RESEND_API_KEY"
  put_secret RESEND_FROM_EMAIL "$RESEND_FROM_EMAIL"
fi
if [ -n "$GITHUB_CLIENT_ID" ]; then
  put_secret GITHUB_CLIENT_ID "$GITHUB_CLIENT_ID"
  put_secret GITHUB_CLIENT_SECRET "$GITHUB_CLIENT_SECRET"
fi
if [ -n "$GOOGLE_CLIENT_ID" ]; then
  put_secret GOOGLE_CLIENT_ID "$GOOGLE_CLIENT_ID"
  put_secret GOOGLE_CLIENT_SECRET "$GOOGLE_CLIENT_SECRET"
fi
echo ""

# ── Summary ────────────────────────────────────────────

echo "======================================="
echo "AwaitStep is running on Cloudflare: ${PUBLIC_URL}"
echo ""
echo "Check it:      curl ${PUBLIC_URL}/api/health"
echo "API logs:      pnpm --dir apps/api exec wrangler tail ${API_NAME}"
echo "Web logs:      pnpm --dir apps/api exec wrangler tail ${WEB_NAME}"
echo "Database:      pnpm --dir apps/api exec wrangler d1 info ${DB_NAME}"
echo "Update later:  git pull, then run this script again"
echo ""
if [ -n "$RESEND_API_KEY" ] || [ -n "$GITHUB_CLIENT_ID" ] || [ -n "$GOOGLE_CLIENT_ID" ]; then
  echo "Sign in at ${PUBLIC_URL}/sign-in"
  if [ -n "$GITHUB_CLIENT_ID" ] || [ -n "$GOOGLE_CLIENT_ID" ]; then
    echo "OAuth callback URLs: ${PUBLIC_URL}/api/auth/callback/github (or /google)"
  fi
else
  echo "No sign-in method is set up yet. For a first sign-in without email, print the"
  echo "links to the Worker's log, then watch it with the API logs command above:"
  echo "  printf 1 | pnpm --dir apps/api exec wrangler secret put LOG_EMAIL_LINKS --name ${API_NAME}"
fi
