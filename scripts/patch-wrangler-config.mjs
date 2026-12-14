#!/usr/bin/env node

/**
 * Writes apps/api/wrangler.json and apps/web/wrangler.json (both gitignored)
 * from the committed wrangler.jsonc files and environment variables. Used by
 * CI (deploy-cf.yml) and scripts/cf-install.sh, so deployment-specific values
 * are never committed and the tree stays clean.
 *
 * Usage:
 *   node scripts/patch-wrangler-config.mjs
 *
 * All configuration is read from environment variables (prefixed with CF_).
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = new URL('..', import.meta.url).pathname

function stripJsonComments(text) {
  // Remove single-line comments that are NOT inside strings.
  // Walk character by character to track whether we're inside a string.
  let result = ''
  let inString = false
  let escape = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (escape) {
      result += ch
      escape = false
      continue
    }
    if (ch === '\\' && inString) {
      result += ch
      escape = true
      continue
    }
    if (ch === '"') {
      inString = !inString
      result += ch
      continue
    }
    if (!inString && ch === '/' && text[i + 1] === '/') {
      // Skip to end of line
      while (i < text.length && text[i] !== '\n') i++
      result += '\n'
      continue
    }
    result += ch
  }
  // Remove trailing commas before } or ]
  return result.replace(/,(\s*[}\]])/g, '$1')
}

function readJsonc(path) {
  const raw = readFileSync(path, 'utf-8')
  return JSON.parse(stripJsonComments(raw))
}

function writeJson(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n', 'utf-8')
}

/**
 * The public address as an origin (`https://host[:port]`), the one form both
 * BETTER_AUTH_URL and CORS_ORIGIN take. A path or a missing scheme is refused
 * rather than trimmed, so the two can't disagree.
 */
export function publicOrigin(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error(
      `CF_PUBLIC_URL must be an address like https://app.example.com (got "${value}")`,
    )
  }
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    `${url.origin}/` !== url.href.replace(/\/?$/, '/')
  ) {
    throw new Error(
      `CF_PUBLIC_URL must be only a scheme and host, like https://app.example.com (got "${value}")`,
    )
  }
  return url.origin
}

function env(key) {
  return process.env[key] || undefined
}

/** A `true`/`false` variable, or `fallback` when it is not set; anything else is refused. */
export function booleanVar(key, fallback) {
  const value = env(key)
  if (value === undefined) return fallback
  const normalized = value.trim().toLowerCase()
  if (normalized === 'true') return true
  if (normalized === 'false') return false
  throw new Error(`${key} must be true or false (got "${value}")`)
}

/**
 * What this Worker records: logs and traces on and kept, one event per request
 * off, unless CF_LOGS_PERSIST, CF_TRACES_PERSIST or CF_INVOCATION_LOGS say
 * otherwise. Cloudflare charges for the logs and traces it keeps.
 */
function patchObservability(config) {
  const observability = config.observability ?? {}
  observability.logs = {
    ...observability.logs,
    persist: booleanVar('CF_LOGS_PERSIST', true),
    invocation_logs: booleanVar('CF_INVOCATION_LOGS', false),
  }
  observability.traces = {
    ...observability.traces,
    persist: booleanVar('CF_TRACES_PERSIST', true),
  }
  config.observability = observability
}

// --- API Worker config ---

function patchApiConfig() {
  const configPath = resolve(ROOT, 'apps/api/wrangler.jsonc')
  const config = readJsonc(configPath)

  // Postgres through Hyperdrive replaces D1: the Worker uses HYPERDRIVE when it is bound.
  const hyperdriveId = env('CF_HYPERDRIVE_ID')
  if (hyperdriveId) {
    delete config.d1_databases
    config.hyperdrive = [{ binding: 'HYPERDRIVE', id: hyperdriveId }]
  }

  // D1 database ID (required without Hyperdrive). Every entry is the same
  // database: the core tables and the install's own (INSTANCE_DB).
  const d1Id = env('CF_D1_DATABASE_ID')
  if (d1Id) {
    for (const database of config.d1_databases ?? []) database.database_id = d1Id
  }

  // Smart Placement runs the Worker near the database rather than the visitor.
  const placementMode = env('CF_PLACEMENT_MODE')
  if (placementMode) {
    config.placement = { mode: placementMode }
  }

  // Worker name
  const apiName = env('CF_API_WORKER_NAME')
  if (apiName) {
    config.name = apiName
  }

  // Compatibility date
  const compatDate = env('CF_COMPATIBILITY_DATE')
  if (compatDate) {
    config.compatibility_date = compatDate
  }

  // Container instance type (lite, basic, standard-1 … standard-4)
  const instanceType = env('CF_CONTAINER_INSTANCE_TYPE')
  if (instanceType && config.containers?.[0]) {
    config.containers[0].instance_type = instanceType
  }

  // How many sandbox containers may run at once, deploys and test sessions together
  const maxInstances = env('CF_CONTAINER_MAX_INSTANCES')
  if (maxInstances && config.containers?.[0]) {
    // Anything but a count would deploy with no limit of ours at all.
    if (!/^[1-9]\d*$/.test(maxInstances)) {
      throw new Error(
        `CF_CONTAINER_MAX_INSTANCES must be a whole number of 1 or more (got "${maxInstances}")`,
      )
    }
    config.containers[0].max_instances = parseInt(maxInstances, 10)
  }
  // The Worker holds its test sessions under this number, and cannot read it from here.
  if (config.containers?.[0]?.max_instances) {
    config.vars = config.vars || {}
    config.vars.SANDBOX_MAX_INSTANCES = String(config.containers[0].max_instances)
  }

  // Custom vars
  const appName = env('CF_APP_NAME')
  if (appName) {
    config.vars = config.vars || {}
    config.vars.APP_NAME = appName
  }

  const registryUrl = env('CF_REGISTRY_URL')
  if (registryUrl) {
    config.vars = config.vars || {}
    config.vars.REGISTRY_URL = registryUrl
  }

  const runReportUrl = env('CF_RUN_REPORT_URL')
  if (runReportUrl) {
    config.vars = config.vars || {}
    config.vars.RUN_REPORT_URL = runReportUrl
  }

  // BETTER_AUTH_URL — the address people open: the web Worker's. The API
  // Worker has no public URL of its own (workers_dev is off); the web Worker
  // reaches it over the service binding and serves /api on its own host.
  const publicUrl = env('CF_PUBLIC_URL')
  if (publicUrl) {
    config.vars = config.vars || {}
    config.vars.BETTER_AUTH_URL = publicOrigin(publicUrl)
  }

  // Sandbox timeout configuration
  const sandboxDeployTimeout = env('CF_SANDBOX_DEPLOY_TIMEOUT')
  if (sandboxDeployTimeout) {
    config.vars = config.vars || {}
    config.vars.SANDBOX_DEPLOY_TIMEOUT = sandboxDeployTimeout
  }

  const sandboxSleepAfter = env('CF_SANDBOX_SLEEP_AFTER')
  if (sandboxSleepAfter) {
    config.vars = config.vars || {}
    config.vars.SANDBOX_SLEEP_AFTER = sandboxSleepAfter
  }

  patchObservability(config)

  const outPath = resolve(ROOT, 'apps/api/wrangler.json')
  writeJson(outPath, config)
  console.log(`[patch] API config written to ${outPath}`)
  return config
}

// --- Web Worker config ---

function patchWebConfig(apiWorkerName) {
  const configPath = resolve(ROOT, 'apps/web/wrangler.jsonc')
  const config = readJsonc(configPath)

  // Worker name
  const webName = env('CF_WEB_WORKER_NAME')
  if (webName) {
    config.name = webName
  }

  // The API's node registry: the web's image policy lets its icons load.
  const webRegistryUrl = env('CF_REGISTRY_URL')
  if (webRegistryUrl) {
    config.vars = config.vars || {}
    config.vars.REGISTRY_URL = webRegistryUrl
  }

  // API service binding name (must match the API worker name)
  if (apiWorkerName && config.services?.[0]) {
    config.services[0].service = apiWorkerName
  }

  // Custom route
  const customRoute = env('CF_WEB_ROUTE')
  if (customRoute) {
    const zoneName = env('CF_WEB_ROUTE_ZONE')
    config.routes = [
      { pattern: customRoute, ...(zoneName ? { zone_name: zoneName } : { custom_domain: true }) },
    ]
  }

  // Custom domain (shorthand — just the domain, no zone needed)
  const customDomain = env('CF_WEB_CUSTOM_DOMAIN')
  if (customDomain && !env('CF_WEB_ROUTE')) {
    config.routes = [{ pattern: customDomain, custom_domain: true }]
  }

  // Compatibility date
  const compatDate = env('CF_COMPATIBILITY_DATE')
  if (compatDate) {
    config.compatibility_date = compatDate
  }

  patchObservability(config)

  // Beside the committed jsonc, never over it: wrangler and the Vite plugin
  // read wrangler.json first (gitignored), and the BUILD_TARGET=cf build turns
  // it into dist/server/wrangler.json.
  const outPath = resolve(ROOT, 'apps/web/wrangler.json')
  writeJson(outPath, config)
  console.log(`[patch] Web config written to ${outPath}`)
}

// --- Run ---

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const apiConfig = patchApiConfig()
    patchWebConfig(apiConfig.name)
    console.log('[patch] Done')
  } catch (error) {
    console.error(`[patch] ${error instanceof Error ? error.message : error}`)
    process.exit(1)
  }
}
