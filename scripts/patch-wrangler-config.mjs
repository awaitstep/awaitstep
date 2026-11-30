#!/usr/bin/env node

/**
 * Patches wrangler.jsonc configs with values from environment variables.
 * Used by CI/CD (deploy-cf.yml) to inject deployment-specific configuration
 * without committing secrets or account-specific values.
 *
 * Usage:
 *   node scripts/patch-wrangler-config.mjs
 *
 * All configuration is read from environment variables (prefixed with CF_).
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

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

function env(key) {
  return process.env[key] || undefined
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

  // Container instance type (lite, basic, standard)
  const instanceType = env('CF_CONTAINER_INSTANCE_TYPE')
  if (instanceType && config.containers?.[0]) {
    config.containers[0].instance_type = instanceType
  }

  // Max container instances
  const maxInstances = env('CF_CONTAINER_MAX_INSTANCES')
  if (maxInstances && config.containers?.[0]) {
    config.containers[0].max_instances = parseInt(maxInstances, 10)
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

  // BETTER_AUTH_URL — always the API worker URL (not sensitive, set as var)
  const apiUrl = env('CF_API_WORKER_URL')
  if (apiUrl) {
    config.vars = config.vars || {}
    config.vars.BETTER_AUTH_URL = apiUrl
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

  // API Worker URL (for client-side fetches)
  const apiUrl = env('CF_API_WORKER_URL')
  if (apiUrl) {
    config.vars = config.vars || {}
    config.vars.API_URL = apiUrl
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

  // Auth method flags
  const magicLink = env('CF_MAGIC_LINK_ENABLED')
  if (magicLink !== undefined) {
    config.vars = config.vars || {}
    config.vars.MAGIC_LINK_ENABLED = magicLink
  }

  const githubEnabled = env('CF_GITHUB_ENABLED')
  if (githubEnabled !== undefined) {
    config.vars = config.vars || {}
    config.vars.GITHUB_ENABLED = githubEnabled
  }

  const googleEnabled = env('CF_GOOGLE_ENABLED')
  if (googleEnabled !== undefined) {
    config.vars = config.vars || {}
    config.vars.GOOGLE_ENABLED = googleEnabled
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

  // Write patched config back to jsonc (Vite reads this during BUILD_TARGET=cf build,
  // then generates dist/server/wrangler.json with resolved virtual modules)
  const outPath = resolve(ROOT, 'apps/web/wrangler.jsonc')
  writeJson(outPath, config)
  console.log(`[patch] Web config written to ${outPath}`)
}

// --- Run ---

const apiConfig = patchApiConfig()
patchWebConfig(apiConfig.name)

console.log('[patch] Done')
