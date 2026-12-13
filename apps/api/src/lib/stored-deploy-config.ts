import type { DeploymentConfigUiSchema, WorkflowProvider } from '@awaitstep/codegen'
import type { ScheduleEntry } from '@awaitstep/ir'
import { withTriggerSchedules } from './schedule-config.js'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parsedJsonObject(text: string | null): Record<string, unknown> | null {
  if (!text) return null
  try {
    const value: unknown = JSON.parse(text)
    return isPlainObject(value) ? value : null
  } catch {
    return null
  }
}

/**
 * The settings saved for a workflow on one account, as the provider reads
 * them: null when none are saved or the row can't be read or no longer passes
 * its schema. A legacy `triggerCode` (moved to the workflow) is dropped first,
 * so an old row keeps its routes and flags.
 */
export function savedDeploymentConfig(
  provider: WorkflowProvider,
  stored: string | null,
): Record<string, unknown> | null {
  const raw = parsedJsonObject(stored)
  if (!raw) return null
  const { triggerCode: _legacy, ...settings } = raw
  const parsed = provider.deploymentConfigSchema.safeParse(settings)
  return parsed.success ? (parsed.data as Record<string, unknown>) : null
}

/**
 * Whether a workflow's legacy `deployConfig`, stored, names the same route as
 * one sent (none and none are the same).
 */
export function sameLegacyRoute(
  stored: string | null | undefined,
  sent: { route?: { pattern: string; zoneName: string } },
): boolean {
  const route = parsedJsonObject(stored ?? null)?.route
  const kept = isPlainObject(route) ? [route.pattern, route.zoneName] : null
  const next = sent.route ? [sent.route.pattern, sent.route.zoneName] : null
  return JSON.stringify(kept) === JSON.stringify(next)
}

/** A workflow's legacy `deployConfig` (`PATCH /workflows/:id`) as deploy settings: its route. */
function legacyDeploymentConfig(
  provider: WorkflowProvider,
  legacy: string | null,
): Record<string, unknown> | null {
  const route = parsedJsonObject(legacy)?.route
  if (!isPlainObject(route)) return null
  const parsed = provider.deploymentConfigSchema.safeParse({
    routes: [{ pattern: route.pattern, zoneName: route.zoneName }],
  })
  return parsed.success ? (parsed.data as Record<string, unknown>) : null
}

/**
 * What a workflow has on one account before a deploy says anything: the
 * settings saved there, else the route of its legacy `deployConfig`, else
 * nothing beyond the defaults.
 */
export function accountDeploymentConfig(
  provider: WorkflowProvider,
  stored: string | null,
  legacy: string | null,
): Record<string, unknown> | null {
  return savedDeploymentConfig(provider, stored) ?? legacyDeploymentConfig(provider, legacy)
}

/**
 * A workflow's settings on one account (saved, else legacy), else the
 * provider's defaults. A setting they leave out is the default's: that is what
 * the deploy writes, so it is also what the settings page shows.
 */
export function storedDeployConfig(
  provider: WorkflowProvider,
  kind: 'workflow' | 'script',
  stored: string | null,
  legacy: string | null,
): { config: Record<string, unknown>; defaults: Record<string, unknown> } {
  const defaults = provider.getDefaultDeploymentConfig(kind) as Record<string, unknown>
  const account = accountDeploymentConfig(provider, stored, legacy)
  return { config: account ? { ...defaults, ...account } : defaults, defaults }
}

/**
 * Settings sent with a deploy or a settings save, laid over the ones already
 * there: each setting sent replaces that setting, one left out keeps its value,
 * and `null` hands it back to the default. `bindings` is merged by name, so
 * sending one mapping keeps the others. The result is not yet checked against
 * the provider's schema.
 */
export function layerDeploymentConfig(
  base: Record<string, unknown>,
  override: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(override)) {
    if (value === null) delete out[key]
    else if (key === 'bindings' && isPlainObject(value) && isPlainObject(base.bindings)) {
      out.bindings = { ...base.bindings, ...value }
    } else out[key] = value
  }
  return out
}

export interface DeploymentConfigSources {
  provider: WorkflowProvider
  kind: 'workflow' | 'script'
  /** The settings saved for the workflow on the account, as stored; null with none. */
  stored: string | null
  /** The workflow's legacy `deployConfig`, as stored; null with none. */
  legacy: string | null
  /** The settings sent with this deploy, for it alone; absent when none were. */
  override?: Record<string, unknown>
  /** The version's Trigger node schedules, which every deploy writes. */
  schedules: readonly ScheduleEntry[]
}

export type ResolvedDeploymentConfig =
  { config: Record<string, unknown> } | { error: string; status: 422; details: unknown }

/**
 * What a deploy goes out with, and what its previews show: the settings sent
 * with it laid over the account's (saved, else legacy), all on the kind's
 * defaults, with the Trigger node's schedules. A setting none of them names
 * deploys as the default says (a workflow's workers.dev is off, D-9), not as
 * wrangler's. A saved row that no longer passes the schema is passed over
 * rather than failing the deploy; settings sent that don't pass are refused.
 */
export function resolveDeploymentConfig(
  sources: DeploymentConfigSources,
): ResolvedDeploymentConfig {
  const parsed = sources.provider.deploymentConfigSchema.safeParse(layeredSettings(sources))
  if (!parsed.success) {
    return { error: 'Invalid deployment config', status: 422, details: parsed.error }
  }
  return { config: onDefaults(sources, parsed.data as Record<string, unknown>) }
}

/**
 * What a preview draws: the deploy's settings when they pass, else the ones
 * that do. The page previews settings while they are typed, so one that the
 * schema refuses is left out, as its default, rather than blanking the file;
 * nothing unchecked reaches the provider's file builder.
 */
export function previewDeploymentConfig(sources: DeploymentConfigSources): Record<string, unknown> {
  return onDefaults(sources, acceptedSettings(sources.provider, layeredSettings(sources)))
}

function layeredSettings(sources: DeploymentConfigSources): Record<string, unknown> {
  const account = accountDeploymentConfig(sources.provider, sources.stored, sources.legacy) ?? {}
  return sources.override ? layerDeploymentConfig(account, sources.override) : account
}

function onDefaults(
  { provider, kind, schedules }: DeploymentConfigSources,
  settings: Record<string, unknown>,
): Record<string, unknown> {
  const defaults = provider.getDefaultDeploymentConfig(kind) as Record<string, unknown>
  return withTriggerSchedules({ ...defaults, ...settings }, provider, schedules) as Record<
    string,
    unknown
  >
}

/** Passes a schema makes over what it refused before the preview gives up on the settings. */
const ACCEPT_PASSES = 3

/**
 * The settings the provider's schema accepts: each pass leaves out the
 * top-level settings its issues name, one parse a pass however many there are.
 */
function acceptedSettings(
  provider: WorkflowProvider,
  settings: Record<string, unknown>,
): Record<string, unknown> {
  let rest = settings
  for (let pass = 0; pass < ACCEPT_PASSES; pass++) {
    const parsed = provider.deploymentConfigSchema.safeParse(rest)
    if (parsed.success) return parsed.data as Record<string, unknown>
    const refused = refusedKeys(parsed.error)
    if (refused.size === 0) return {}
    rest = Object.fromEntries(Object.entries(rest).filter(([key]) => !refused.has(key)))
  }
  return {}
}

/** The top-level settings a schema's issues name: unknown ones, and those with a bad value. */
function refusedKeys(error: unknown): Set<string> {
  const refused = new Set<string>()
  const issues = isPlainObject(error) && Array.isArray(error.issues) ? error.issues : []
  for (const issue of issues) {
    if (!isPlainObject(issue)) continue
    if (Array.isArray(issue.keys)) {
      for (const key of issue.keys) if (typeof key === 'string') refused.add(key)
    }
    const top = Array.isArray(issue.path) ? issue.path[0] : undefined
    if (typeof top === 'string') refused.add(top)
  }
  return refused
}

/**
 * The settings a deploy went out with, from its recorded snapshot, as the
 * provider reads them: null without one, or when it no longer passes the
 * schema. The step manifest pinned in with them (and a legacy `triggerCode`)
 * is not a setting.
 */
export function deployedSettings(
  provider: WorkflowProvider,
  snapshot: string | null,
): Record<string, unknown> | null {
  const raw = parsedJsonObject(snapshot)
  if (!raw) return null
  const { stepManifest: _manifest, triggerCode: _legacy, ...settings } = raw
  const parsed = provider.deploymentConfigSchema.safeParse(settings)
  return parsed.success ? (parsed.data as Record<string, unknown>) : null
}

/** Only the settings a provider's settings form shows (its fields' top-level keys). */
export function shownSettings(
  settings: Record<string, unknown>,
  uiSchema: DeploymentConfigUiSchema | undefined,
): Record<string, unknown> {
  const shown = new Set(
    (uiSchema?.groups ?? []).flatMap((g) => g.fields.map((f) => f.path.split('.')[0]!)),
  )
  return Object.fromEntries(Object.entries(settings).filter(([key]) => shown.has(key)))
}

/**
 * The settings to remember for a workflow's next deploy, from a deploy asked
 * to keep them or a settings save: all of them, less what the provider says
 * only repeats the install's default. Wherever the logging came from (the
 * request, the stored row or the default), a value equal to the default is
 * left to it, so the workflow follows a changed default and Reset to defaults
 * works.
 */
export function ownDeploymentConfig(
  provider: WorkflowProvider,
  config: Record<string, unknown>,
): Record<string, unknown> {
  return provider.ownDeploymentConfig?.(config) ?? config
}
