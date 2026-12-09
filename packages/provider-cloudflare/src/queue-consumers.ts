import { CloudflareApiError } from './api-error.js'
import type { CFQueue } from './api.js'

/** The two calls the tidy-up makes: a page of the account's queues, and one consumer's removal. */
export interface QueueConsumerApi {
  listQueues(page: number): Promise<CFQueue[]>
  deleteQueueConsumer(queueId: string, consumerId: string): Promise<void>
}

/** More pages than nearly any account has queues for: past it the read stops, and says so. */
const MAX_PAGES = 50
/**
 * How long the tidy-up may go on starting calls. Each call has its own timeout, so an account that has
 * stopped answering holds a finished deploy up by about this much again, not by every call's turn.
 */
const TIDY_UP_MS = 30_000

/**
 * Detaches a Worker from the queues its deploy no longer names. `wrangler deploy` attaches the consumers
 * in the config and leaves every other one in place, so a queue handler that was removed went on being
 * sent the queue's messages: each failed, was retried and was billed, with nothing in the app showing why.
 *
 * Returns the queues it detached the Worker from, and what it could not do in words for the deploy's
 * warnings. The deploy itself has succeeded, and nothing here fails it. A token that may not read queues
 * is not a failure: a Worker consumes a queue only through a deploy whose token could, and most never do.
 */
export async function detachDroppedQueueConsumers(
  api: QueueConsumerApi,
  workerName: string,
  keptQueues: readonly string[],
  now: () => number = Date.now,
): Promise<{ detached: string[]; warnings: string[] }> {
  const kept = new Set(keptQueues)
  const deadline = now() + TIDY_UP_MS
  const inTime = () => {
    if (now() > deadline) throw new Error('Cloudflare took too long to answer')
  }
  const detached: string[] = []
  const warnings: string[] = []
  let attached: Array<{ queue: CFQueue; consumerId: string }>
  try {
    const read = await consumersOf(api, workerName, inTime)
    attached = read.found
    if (!read.whole) {
      warnings.push(
        `This account has more queues than a deploy reads (${MAX_PAGES} pages): if this worker used to handle a queue it no longer does, check that queue’s consumers in Cloudflare.`,
      )
    }
  } catch (err) {
    if (err instanceof CloudflareApiError && (err.status === 401 || err.status === 403)) {
      return { detached, warnings }
    }
    warnings.push(
      `Couldn’t check for queues an earlier deploy attached this worker to: ${messageOf(err)}`,
    )
    return { detached, warnings }
  }
  for (const { queue, consumerId } of attached) {
    if (kept.has(queue.queue_name)) continue
    try {
      inTime()
      await api.deleteQueueConsumer(queue.queue_id, consumerId)
      detached.push(queue.queue_name)
    } catch (err) {
      // Removed meanwhile is what was wanted.
      if (err instanceof CloudflareApiError && err.status === 404) continue
      warnings.push(
        `This worker no longer handles the queue "${queue.queue_name}" but is still attached to it: its messages will fail. Remove the consumer in Cloudflare (${messageOf(err)}).`,
      )
    }
  }
  return { detached, warnings }
}

/** What a deploy says of a queue it detached its Worker from. */
export function detachedQueueNote(queue: string): string {
  return `Detached this worker from the queue "${queue}", which it no longer handles.`
}

/**
 * Every queue on the account the Worker is a consumer of, with the consumer's id there. `whole` is false
 * when the account has more pages of queues than are read.
 */
async function consumersOf(api: QueueConsumerApi, workerName: string, inTime: () => void) {
  const found: Array<{ queue: CFQueue; consumerId: string }> = []
  const seen = new Set<string>()
  for (let page = 1; page <= MAX_PAGES; page++) {
    inTime()
    const queues = await api.listQueues(page)
    // An API that ignores `page` answers the first one again: nothing new means the end.
    const fresh = queues.filter((queue) => !seen.has(queue.queue_id))
    if (fresh.length === 0) return { found, whole: true }
    for (const queue of fresh) {
      seen.add(queue.queue_id)
      for (const consumer of queue.consumers ?? []) {
        const its = consumer.script === workerName || consumer.service === workerName
        if (consumer.type === 'worker' && its && consumer.consumer_id) {
          found.push({ queue, consumerId: consumer.consumer_id })
        }
      }
    }
  }
  return { found, whole: false }
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
