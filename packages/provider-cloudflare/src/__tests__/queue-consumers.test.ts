import { describe, expect, it } from 'vitest'
import { CloudflareApiError } from '../api-error.js'
import type { CFQueue } from '../api.js'
import { detachDroppedQueueConsumers, type QueueConsumerApi } from '../queue-consumers.js'

const WORKER = 'awaitstep-wf-1'

const queue = (name: string, ...consumers: NonNullable<CFQueue['consumers']>): CFQueue => ({
  queue_id: `id-${name}`,
  queue_name: name,
  consumers,
})
const worker = (script: string, id = `c-${script}`) => ({
  consumer_id: id,
  type: 'worker',
  script,
})

function account(pages: CFQueue[][], fail: { list?: Error; detach?: Error } = {}) {
  const detached: string[] = []
  const api: QueueConsumerApi = {
    async listQueues(page) {
      if (fail.list) throw fail.list
      return pages[page - 1] ?? []
    },
    async deleteQueueConsumer(queueId, consumerId) {
      if (fail.detach) throw fail.detach
      detached.push(`${queueId}/${consumerId}`)
    },
  }
  return { api, detached }
}

// wrangler attaches the consumers a deploy names and leaves the rest: a removed handler's queue went on
// sending the Worker messages it had nothing to take them with.
describe('queues a deploy no longer names', () => {
  it('are detached from the Worker, and the ones it names are left', async () => {
    const { api, detached } = account([
      [queue('jobs', worker(WORKER)), queue('emails', worker(WORKER))],
    ])
    // Named, for the deploy to say and the audit log to keep: a consumer was removed from the account.
    expect(await detachDroppedQueueConsumers(api, WORKER, ['emails'])).toEqual({
      detached: ['jobs'],
      warnings: [],
    })
    expect(detached).toEqual([`id-jobs/c-${WORKER}`])
  })

  it('leaves other Workers’ consumers and pull consumers where they are', async () => {
    const { api, detached } = account([
      [
        queue('jobs', worker('awaitstep-wf-2'), { consumer_id: 'pull', type: 'http_pull' }),
        queue('old', { consumer_id: 'svc', type: 'worker', service: WORKER }),
      ],
    ])
    await detachDroppedQueueConsumers(api, WORKER, [])
    // Older consumers name the Worker as `service`.
    expect(detached).toEqual(['id-old/svc'])
  })

  it('reads every page of the account’s queues, and stops when a page repeats', async () => {
    const first = [queue('a', worker(WORKER, 'c1'))]
    const paged = account([first, [queue('b', worker(WORKER, 'c2'))], []])
    await detachDroppedQueueConsumers(paged.api, WORKER, [])
    expect(paged.detached).toEqual(['id-a/c1', 'id-b/c2'])
    // An API that ignores `page` would answer the first one for ever.
    const stuck = account(Array.from({ length: 60 }, () => first))
    await detachDroppedQueueConsumers(stuck.api, WORKER, [])
    expect(stuck.detached).toEqual(['id-a/c1'])
  })

  it('says so when the account has more queues than it read', async () => {
    const many = account(Array.from({ length: 51 }, (_, page) => [queue(`q${page}`)]))
    expect((await detachDroppedQueueConsumers(many.api, WORKER, [])).warnings).toEqual([
      expect.stringContaining('more queues than a deploy reads'),
    ])
  })

  // Each call has its own timeout: an account that has stopped answering must not hold a finished
  // deploy up for every call's turn.
  it('gives up, with a warning, once the account has been slow for half a minute', async () => {
    let clock = 0
    const slow = account(
      Array.from({ length: 10 }, (_, page) => [queue(`q${page}`, worker(WORKER))]),
    )
    const listQueues = slow.api.listQueues.bind(slow.api)
    slow.api.listQueues = async (page) => {
      clock += 20_000
      return listQueues(page)
    }
    expect(await detachDroppedQueueConsumers(slow.api, WORKER, [], () => clock)).toEqual({
      detached: [],
      warnings: [
        'Couldn’t check for queues an earlier deploy attached this worker to: Cloudflare took too long to answer',
      ],
    })
    expect(slow.detached).toEqual([])
  })

  it.each([401, 403])(
    'says nothing when the token may not read queues (%i): such a Worker consumes none',
    async (status) => {
      const { api } = account([], { list: new CloudflareApiError('Authentication error', status) })
      expect(await detachDroppedQueueConsumers(api, WORKER, [])).toEqual({
        detached: [],
        warnings: [],
      })
    },
  )

  it('warns, without failing the deploy, when the queues could not be read', async () => {
    const { api } = account([], { list: new CloudflareApiError('Internal error', 500) })
    expect((await detachDroppedQueueConsumers(api, WORKER, [])).warnings).toEqual([
      'Couldn’t check for queues an earlier deploy attached this worker to: Internal error',
    ])
  })

  it('names the queue it could not detach, and counts one already detached as done', async () => {
    const pages = [[queue('jobs', worker(WORKER))]]
    const refused = account(pages, { detach: new CloudflareApiError('Not allowed', 403) })
    expect(await detachDroppedQueueConsumers(refused.api, WORKER, [])).toEqual({
      detached: [],
      warnings: [
        'This worker no longer handles the queue "jobs" but is still attached to it: its messages will fail. Remove the consumer in Cloudflare (Not allowed).',
      ],
    })
    const gone = account(pages, { detach: new CloudflareApiError('Not found', 404) })
    expect(await detachDroppedQueueConsumers(gone.api, WORKER, [])).toEqual({
      detached: [],
      warnings: [],
    })
  })
})
