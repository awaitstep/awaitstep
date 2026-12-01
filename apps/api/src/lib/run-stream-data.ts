import type { WorkflowRunDetail } from '@awaitstep/codegen'
import type { RunView } from './run-view.js'

/** A message longer than this is not sent: the page is told to read that part itself. */
export const MAX_SENT_CHARS = 256 * 1024

export interface RunDataInput {
  /** The run as its page shows it, for what was just read of it; null when it is gone. */
  view(detail: WorkflowRunDetail | null): Promise<RunView | null>
  /** Whether the viewer may still be sent it. */
  allow(): Promise<boolean>
  send(event: string, data: unknown): Promise<unknown>
  /** With nothing seen to change, the view is still built this often: another writer may have moved the record. */
  everyMs: number
}

/**
 * Sends the parts of a run's view that changed since they were last sent:
 * its steps, then its record, so a page that stops at a record that has ended
 * has the last of the steps. Only marks of what was sent are kept.
 */
export function runDataSender(input: RunDataInput) {
  let seen = ''
  let builtAt = -Infinity
  const sent = { steps: '', record: '' }

  return async (detail: WorkflowRunDetail | null): Promise<boolean> => {
    const mark = detail ? markOf(withoutOutputs(detail)) : ''
    const now = Date.now()
    if (mark !== '' && mark === seen && now - builtAt < input.everyMs) return false
    const view = await input.view(detail)
    seen = mark
    builtAt = now
    if (!view) return false
    let changed = false
    for (const part of ['steps', 'record'] as const) {
      const text = JSON.stringify(view[part])
      const next = markOf(text)
      if (next === sent[part]) continue
      if (!(await input.allow())) return changed
      if (text.length > MAX_SENT_CHARS) await input.send('reload', { what: part })
      else await input.send(part, view[part])
      sent[part] = next
      changed = true
    }
    return changed
  }
}

/** What a page shows of the detail: a step's own output is not among it. */
function withoutOutputs(detail: WorkflowRunDetail): string {
  return JSON.stringify({
    ...detail,
    steps: detail.steps.map(({ output: _output, ...step }) => step),
  })
}

/** A short mark of a text (cyrb53 and its length): for telling a change, not for trust. */
function markOf(text: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 2654435761)
    h2 = Math.imul(h2 ^ code, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return `${text.length}:${4294967296 * (2097151 & h2) + (h1 >>> 0)}`
}
