import type { CallToolResult } from '@modelcontextprotocol/server'
import type { AssistantActionKind, AssistantActionResult } from '@awaitstep/ir'
import { instanceStatusWord } from '../lib/test-session-stream.js'
import type { InstallAnswer } from './install-nodes.js'

/** What of an outcome the model is told with the next message, beyond what the page shows. */
const DETAIL_MAX = 8_000

/** A card says what to make of it; the API’s two words don’t. */
export const GONE = 'It’s gone, or you can’t open it any more.'

export type StoredResult = AssistantActionResult & { detail?: string }

interface TestAnswer {
  sessionId?: string
  instanceId?: string
  done?: boolean
  error?: string
  run?: unknown
  response?: { status: number }
}

/** What carrying out an action came to, from its tool's answer. */
export function pressResult(
  kind: AssistantActionKind,
  result: CallToolResult,
  /** It ran with changes that were not kept yet. */
  proposed = false,
): { ok: boolean; stored: StoredResult } {
  const text = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n')
  const detail = text.slice(0, DETAIL_MAX)
  const body = parse(text)
  if (kind === 'test' && body?.['sessionId']) {
    const { sessionId, instanceId, done, error, run, response } = body as TestAnswer
    // A function answers at once, with no run to follow.
    const passed = response
      ? response.status >= 200 && response.status < 300
      : done === true && instanceStatusWord(run) === 'complete'
    return {
      ok: !result.isError,
      stored: {
        ...(error && { error: reason(error) }),
        test: {
          sessionId: sessionId!,
          instanceId: instanceId ?? null,
          done: response !== undefined || done === true,
          passed,
          ...(proposed && { proposed }),
        },
        detail,
      },
    }
  }
  if (kind === 'install' && !result.isError) {
    const { failed } = body as unknown as InstallAnswer
    if (failed.length === 0) return { ok: true, stored: { detail } }
    const failedNodes = failed.map(({ nodeId }) => nodeId)
    return { ok: false, stored: { error: failed[0]!.error, failedNodes, detail } }
  }
  if (result.isError) return { ok: false, stored: { error: reason(text), detail } }
  // Taken away between the asking and the press.
  if (kind === 'variables' && !(body?.['added'] as unknown[] | undefined)?.length) {
    return { ok: false, stored: { error: GONE, detail } }
  }
  const runId = body?.['runId']
  return { ok: true, stored: { ...(typeof runId === 'string' && { runId }), detail } }
}

/** A refusal's own words: tools answer `HTTP <status>: <body>`. */
function reason(text: string): string {
  const body = parse(text.replace(/^HTTP \d+: /, ''))
  const error = body?.['error'] ?? body?.['body']
  if (error === 'Not found') return GONE
  return typeof error === 'string' && error ? error : 'It didn’t work.'
}

function parse(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}
