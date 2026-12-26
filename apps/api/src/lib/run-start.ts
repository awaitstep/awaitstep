import {
  InstanceExistsError,
  ProviderBusyError,
  RunRefusedError,
  RunGoneError,
  namedInstanceId,
  sendEventBody,
  type ProviderConfig,
  type WorkflowProvider,
} from '@awaitstep/codegen'
import type { DeployedConnection, WorkflowRun, WorkflowScope } from '@awaitstep/db'
import { inputSourceOf, validateInputs, type WorkflowTrigger } from '@awaitstep/ir'
import { CALL_TICKET_HEADER } from '@awaitstep/sdk'
import { NOT_JSON, triggerRequestOf } from './trigger-request.js'
import { resolveProvider } from './provider-resolver.js'
import { deployedSettings } from './stored-deploy-config.js'
import { createLogger } from './logger.js'
import {
  MAX_RUN_PAYLOAD_BYTES,
  PARAMS_TOO_LARGE,
  asParams,
  jsonBytes,
  recordCall,
  recordRun,
  type CallAnswer,
  type CallBody,
  type LiveWorkflow,
  type RunPayload,
  type RunStartDeps,
  type RunStartOutcome,
  type RunStartRefusal,
} from './run-record.js'
import { startThroughUrl } from './run-through-url.js'
import { withQuery } from './run-request.js'
import { signCallTicket } from './call-ticket.js'

export {
  MAX_RUN_PAYLOAD_BYTES,
  PARAMS_TOO_LARGE,
  jsonBytes,
  callBody,
  refusalResponse,
  runStartDeps,
  type CallAnswer,
  type CallBody,
  type RunPayload,
  type RunStartDeps,
  type RunStartOutcome,
  type RunStartRefusal,
} from './run-record.js'

const log = createLogger('run-start')

// Starting a workflow run and calling a function, once for every way in: the
// dashboard's trigger, call and Run again, and the API's `POST /run/:id`. The
// routes read the request and shape the answer; what is started, on which
// account, and how it is recorded is decided here.

export interface RunTarget {
  workflow: WorkflowScope
  /** The account to run on; null for the one its newest live deploy went out on. */
  connectionId: string | null
}

export const NOT_LIVE = 'This workflow isn’t deployed to that account'
export const NOT_LIVE_ANYWHERE = 'This workflow isn’t live on any of its project’s accounts'
/** An account taken from the project: what is live there keeps running, but nothing is started or changed there. */
export const ACCOUNT_DROPPED =
  'This account isn’t one of the project’s any more. Add it to the project again, or deploy to another account.'
/** A deploy with no recorded workflow name: only a dev database's, from before names were kept. */
export const UNNAMED_DEPLOY =
  'This deployment has no recorded workflow name: deploy it again to run it'
export const FUNCTION_NOT_LIVE = 'This function isn’t live on that account'
export const FUNCTION_NOT_LIVE_ANYWHERE =
  'This function isn’t live on any of its project’s accounts'
export const RUN_NOT_FOUND = 'Run not found'
export { NOT_JSON }
export const INSTANCE_NOT_FOUND = 'Instance not found'
/** A function whose Trigger node has HTTP off: AwaitStep calls it over HTTP, so it can't. */
export const FUNCTION_HTTP_OFF =
  'This function has HTTP off on its Trigger node, so it can’t be called. Turn HTTP on to call it.'

const INVALID_INPUTS = 'The inputs are not valid'
/** What was sent fitted; with the Trigger node's defaults added it no longer does. */
const INPUTS_TOO_LARGE = `With the Trigger node’s defaults added, the inputs are over ${MAX_RUN_PAYLOAD_BYTES / 1024} KB. Send less or shorten the defaults.`

/**
 * Starts one run of a workflow, or sends the built-in send-event body to one,
 * and records what happened. Through the workflow's own URL when its deploy
 * has one (the user's fetch handler decides), else directly through the
 * provider's API. `readPayload` runs alongside the account reads; null from
 * it means the run to repeat isn't there.
 */
export async function startWorkflowRun(
  deps: RunStartDeps,
  target: RunTarget,
  readPayload: () => Promise<RunPayload | null>,
): Promise<RunStartOutcome> {
  const { db, organizationId } = deps
  const { workflow } = target

  if (workflow.kind === 'script') {
    return {
      ok: false,
      status: 400,
      error: 'A function is called: use POST /api/run/:id or Call',
    }
  }

  // Only a connection this workflow was deployed with: the Cloudflare workflow is
  // found by name, so any other account could hold another project's of that name.
  const [connection, payload] = await Promise.all([
    db.getConnectionDeployedWith(target.connectionId, organizationId, workflow.id),
    readPayload(),
  ])
  if (!payload) return { ok: false, status: 404, error: RUN_NOT_FOUND }
  if (!connection) {
    return {
      ok: false,
      status: 404,
      error: target.connectionId === null ? NOT_LIVE_ANYWHERE : NOT_LIVE,
    }
  }

  if (connection.dropped) return { ok: false, status: 409, error: ACCOUNT_DROPPED }

  // Recorded with every successful deploy, so it is missing only from a deploy
  // older than the recorded name: ask for a new deploy rather than guess it.
  if (!connection.deployedName) return { ok: false, status: 409, error: UNNAMED_DEPLOY }

  const live = liveWorkflow(deps, workflow, connection, connection.deployedName)
  const trigger = liveTrigger(connection.deployedTrigger)
  // Through the URL, on the method its Trigger node listens on, so the
  // project's own handlers/fetch.ts runs as for any caller. With HTTP off the
  // worker answers no one, so the run starts directly, inputs checked here.
  return live.runUrl && (!trigger || trigger.http)
    ? startThroughUrl(live, live.runUrl, payload, trigger)
    : startDirectly(live, payload, trigger)
}

/** The Trigger node of the version live on that account, when it has one. */
function liveTrigger(json: string | null): WorkflowTrigger | null {
  if (!json) return null
  try {
    const value = JSON.parse(json) as { inputs?: unknown } | null
    return value && Array.isArray(value.inputs) ? (value as WorkflowTrigger) : null
  } catch {
    return null
  }
}

function liveWorkflow(
  deps: RunStartDeps,
  workflow: WorkflowScope,
  connection: DeployedConnection,
  deployedName: string,
): LiveWorkflow {
  const adapter = resolveProvider(connection.provider, {
    templateResolver: deps.nodeRegistry?.templateResolver,
  })
  // The settings the live deploy went out with carry the instance retention
  // for created runs: a deploy's own settings can differ from the ones saved
  // for the account. Unreadable or stale settings fall back to provider
  // defaults (7-day retention) — a bad row must never block triggering.
  const deploymentConfig = deployedSettings(adapter, connection.deploySettings) ?? undefined
  const credentials = JSON.parse(connection.credentials) as { accountId: string; apiToken: string }
  const config: ProviderConfig = {
    provider: connection.provider,
    credentials,
    options: {
      workflowName: deployedName,
      ...(deploymentConfig !== undefined && { deploymentConfig }),
    },
  }
  // Through the URL only when the provider can call it and tell afterwards
  // whether a run started there.
  const canRunThrough = Boolean(adapter.callFunction && adapter.hasInstance)
  const runUrl = canRunThrough
    ? urlToCall(adapter, connection.serviceUrl, connection.deploySettings)
    : null
  return { deps, workflow, connection, adapter, deployedName, config, runUrl }
}

/** No URL of its own: the body is read as the built-in route reads it, and the provider's API does the rest. */
async function startDirectly(
  live: LiveWorkflow,
  payload: RunPayload,
  trigger: WorkflowTrigger | null,
): Promise<RunStartOutcome> {
  const { adapter, workflow } = live
  if (payload.notJson) return { ok: false, status: 400, error: NOT_JSON }
  const label = adapter.capabilities?.label ?? adapter.name

  // Read as the worker's own route reads it: the body, or `?action=send-event`.
  const event = sendEventBody(
    payload.params,
    payload.query ? new URLSearchParams(payload.query) : undefined,
  )
  if (event) {
    if (!event.ok) return { ok: false, status: 400, error: event.error }
    if (!adapter.sendEvent) {
      return { ok: false, status: 400, error: `Sending events isn’t available for ${label}` }
    }
    try {
      await adapter.sendEvent({ ...event, config: live.config })
    } catch (err) {
      if (err instanceof RunGoneError) return { ok: false, status: 404, error: INSTANCE_NOT_FOUND }
      log.error(`Provider refused an event (workflow ${workflow.id})`, err)
      return { ok: false, status: 502, error: eventFailure(label, err) }
    }
    return { ok: true, outcome: 'event-sent' }
  }

  const named = namedInstanceId(payload.params)
  // A value that breaks a rule is a 422; a body that isn't JSON stays a 400.
  if (!named.ok) return { ok: false, status: 422, error: named.error }
  // Checked as the worker's own Trigger node checks a request: the run gets
  // the declared inputs, defaults filled in. The instance id was read above.
  const checked = trigger
    ? validateInputs(trigger.inputs, payload.params)
    : { ok: true as const, params: payload.params }
  if (!checked.ok) {
    return { ok: false, status: 422, error: INVALID_INPUTS, fields: checked.fields }
  }
  // The routes limit what is sent; defaults can take it past that limit. Run again on an old run can
  // send more than the limit by itself: the defaults aren't to blame then.
  if (trigger && jsonBytes(checked.params) > MAX_RUN_PAYLOAD_BYTES) {
    const sent = jsonBytes(payload.params) > MAX_RUN_PAYLOAD_BYTES
    return { ok: false, status: 422, error: sent ? PARAMS_TOO_LARGE : INPUTS_TOO_LARGE }
  }
  let instanceId: string
  try {
    ;({ instanceId } = await adapter.trigger(workflow.id, checked.params, live.config, {
      ...(named.instanceId && { instanceId: named.instanceId }),
    }))
  } catch (err) {
    if (err instanceof InstanceExistsError) return { ok: false, status: 409, error: err.message }
    if (err instanceof RunRefusedError) return { ok: false, status: 400, error: err.message }
    if (err instanceof ProviderBusyError) {
      return {
        ok: false,
        status: 429,
        error: err.message,
        retryAfterSeconds: err.retryAfterSeconds,
      }
    }
    // Its text names the account and paths: the log keeps it, the caller gets the gist.
    log.error(`Provider refused to start a run (workflow ${workflow.id})`, err)
    return { ok: false, status: 502, error: triggerFailure(label, err) }
  }
  const run = await recordRun(live, instanceId, payload)
  // The provider took an id a recorded run already has (its own copy of that
  // instance is gone): the caller hears what a provider that still had it says.
  if (!run) return { ok: false, status: 409, error: new InstanceExistsError(instanceId).message }
  return { ok: true, outcome: 'started', run }
}

export const STALE_URL =
  'This deployment’s URL isn’t one its settings give: deploy it again to call it'

/** The deploy's URL as the provider judges it against the settings it went out with; null for none to call. */
export function urlToCall(
  adapter: WorkflowProvider,
  recorded: string | null,
  deploySettings: string | null,
): string | null {
  if (!adapter.runUrl) return recorded && adapter.canCallUrl?.(recorded) ? recorded : null
  let settings: unknown
  try {
    settings = deploySettings ? (JSON.parse(deploySettings) as unknown) : undefined
  } catch {
    settings = undefined
  }
  return adapter.runUrl(recorded, settings)
}

/** Why the provider didn't start the run, without its own text: "Cloudflare refused it (HTTP 404)". */
function triggerFailure(provider: string, err: unknown): string {
  const status = (err as { status?: unknown } | null)?.status
  return typeof status === 'number'
    ? `${provider} refused to start the run (HTTP ${status}). Nothing was recorded.`
    : `Couldn’t reach ${provider} to start the run. Nothing was recorded.`
}

/** Why the provider didn't take the event, without its own text. */
function eventFailure(provider: string, err: unknown): string {
  const status = (err as { status?: unknown } | null)?.status
  return typeof status === 'number'
    ? `${provider} refused the event (HTTP ${status}).`
    : `Couldn’t reach ${provider} to send the event.`
}

/**
 * Calls a deployed function (24i): POSTs the body to the URL it is live at on
 * that account and records the call as a run. A call that couldn't be made
 * (not live there, no URL) is refused and records nothing; one that failed —
 * an answer that isn't 2xx, or none at all — is recorded `errored` and tells
 * the function's watchers. The provider decides which URLs it will call from
 * the server. `readBody` runs alongside the account read; null from it means
 * the call to repeat isn't there.
 *
 * A deployed function reports the calls that reach it to the app, which
 * records them. This one is recorded here, with what came back or that
 * nothing did, so it carries a ticket: the function hands it back with its
 * report, and the app then keeps no second run of the same call.
 */
export async function callFunctionRun(
  deps: RunStartDeps,
  target: RunTarget,
  readBody: () => Promise<CallBody | null>,
): Promise<{ ok: true; run: WorkflowRun; answer: CallAnswer } | RunStartRefusal> {
  const { db, organizationId } = deps
  const { workflow } = target

  // Only an account the function is live on: what it answers there is this function.
  const [live, sent] = await Promise.all([
    db.getLiveService(target.connectionId, organizationId, workflow.id),
    readBody(),
  ])
  if (sent === null) return { ok: false, status: 404, error: RUN_NOT_FOUND }
  const { body, contentType } = sent
  if (!live) {
    return {
      ok: false,
      status: 404,
      error: target.connectionId === null ? FUNCTION_NOT_LIVE_ANYWHERE : FUNCTION_NOT_LIVE,
    }
  }
  if (live.dropped) return { ok: false, status: 409, error: ACCOUNT_DROPPED }
  if (!live.serviceUrl) {
    return { ok: false, status: 400, error: 'This deployment has no URL to call' }
  }

  const adapter = resolveProvider(live.provider)
  if (!adapter.callFunction) {
    return { ok: false, status: 400, error: 'Calling a function isn’t available for this provider' }
  }
  // A URL the provider won't call at all is its refusal to give (below).
  const url =
    adapter.canCallUrl?.(live.serviceUrl) === false
      ? live.serviceUrl
      : urlToCall(adapter, live.serviceUrl, live.deploySettings)
  if (!url) return { ok: false, status: 400, error: STALE_URL }
  // Called the way its Trigger node listens; with HTTP off nothing answers over HTTP.
  const trigger = liveTrigger(live.liveTrigger)
  if (trigger && !trigger.http) return { ok: false, status: 409, error: FUNCTION_HTTP_OFF }
  let params: unknown
  if (trigger && inputSourceOf(trigger.http!.method) === 'query') {
    try {
      const text = typeof body === 'string' ? body : new TextDecoder().decode(body)
      params = text.trim() === '' ? undefined : JSON.parse(text)
    } catch {
      return { ok: false, status: 400, error: NOT_JSON }
    }
  }
  const shaped = triggerRequestOf(trigger?.http?.method ?? 'POST', { params, body })
  // Inputs a GET or DELETE can't carry in its query string break its rules: 422.
  if (!shaped.ok) return { ok: false, status: 422, error: shaped.error }
  // No ticket where no function is given anywhere to report: there is no report for it to come back with.
  const ticket =
    deps.runReports && !deps.runReports.unreachable
      ? await signCallTicket(deps.runReports.secret, { workflowId: workflow.id, at: Date.now() })
      : null
  const startedAt = Date.now()
  const result = await adapter.callFunction(
    {
      url: withQuery(url, shaped.query),
      body: shaped.body ?? '',
      method: shaped.method,
      ...(contentType && { contentType }),
      ...(ticket && { headers: { [CALL_TICKET_HEADER]: ticket } }),
    },
    deps.publicFetch,
  )
  if (!result.ok && result.kind === 'refused')
    return { ok: false, status: 400, error: result.reason }

  const run = await recordCall(
    deps,
    {
      workflow,
      versionId: live.versionId,
      versionNumber: live.versionNumber,
      connectionId: live.connectionId,
    },
    {
      // Kept as text: bytes that aren't UTF-8 read back with replacement characters.
      params: asParams(typeof body === 'string' ? body : new TextDecoder().decode(body)),
      // Kept so Run again sends it the same way; null is JSON (the dashboard sends JSON).
      contentType: contentType ?? null,
    },
    result,
    startedAt,
  )
  return { ok: true, run, answer: result }
}
