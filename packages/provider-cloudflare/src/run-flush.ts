import type { RunFlushRequest } from '@awaitstep/codegen'
import { reportCredentials, signedHeaders } from '@awaitstep/sdk'
import { callFunction } from './call-function.js'
import { RUN_FLUSH_PATH } from './codegen/run-tracker.js'

/** A flush is a courtesy to whoever pressed a button: it is not waited on for long. */
const FLUSH_TIMEOUT_MS = 5_000

/** Where the deploy at `url` takes a flush: under whatever path its route gives it. */
function flushUrl(url: string): string | null {
  if (!URL.canParse(url)) return null
  const at = new URL(url)
  return `${at.origin}${at.pathname.replace(/\/+$/, '')}${RUN_FLUSH_PATH}`
}

/**
 * Asks a run's tracker, in the Worker that runs it, to ask Cloudflare about the run and deliver now. Signed
 * with the deploy's report token, as the Worker's own deliveries are; the token is not sent. Goes only to a
 * URL a function call would go to, and a redirect is not followed. Never throws.
 */
export async function flushRun(request: RunFlushRequest, fetcher?: typeof fetch): Promise<boolean> {
  try {
    const credentials = reportCredentials(request.token)
    const url = flushUrl(request.url)
    if (!credentials || !url) return false
    const body = JSON.stringify({ runId: request.instanceId })
    const answer = await callFunction(
      { url, body, headers: await signedHeaders(credentials, 'flush', body) },
      fetcher,
      FLUSH_TIMEOUT_MS,
    )
    return answer.ok && answer.status === 200
  } catch {
    return false
  }
}
