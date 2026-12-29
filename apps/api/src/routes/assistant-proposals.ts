import { Hono, type Context } from 'hono'
import { z } from 'zod'
import type { AssistantProposedDraft } from '@awaitstep/ir'
import type { AssistantPerson } from '@awaitstep/db'
import { decide } from '../assistant/proposal/decide.js'
import { docOf, withDelta } from '../assistant/proposal/delta.js'
import { changesOf, deltaOf } from '../assistant/proposal/stored.js'
import { workflowFor } from '../assistant/facts.js'
import type { AssistantRuntime } from '../assistant/runtime.js'
import { graphHash } from '../lib/graph-hash.js'
import { zValidator } from '../lib/validation.js'
import type { CallApi } from '../mcp/tools/tool.js'
import type { AppEnv } from '../types.js'

const NOT_FOUND = { error: 'Not found' }

const decisionSchema = z.object({
  how: z.enum(['keep', 'discard']),
  /** The changes, by id. */
  changes: z.array(z.string().min(1).max(1024)).min(1).max(1000),
  /** The proposal they were shown in. */
  revision: z.string().min(1).max(64),
  /** “Use Steppy’s”: those kept over what the person changed there since. */
  over: z.array(z.string().max(1024)).max(1000).default([]),
})

function personOf(c: Context<AppEnv>): AssistantPerson {
  return { organizationId: c.get('organizationId'), userId: c.get('userId') }
}

/** What Steppy proposes in a workflow, for the person it works for: read by an editor, kept or discarded by them. */
export function createAssistantProposalRoutes(
  { store }: AssistantRuntime,
  callAs: (c: Context<AppEnv>, projectId: string) => CallApi,
) {
  const proposals = new Hono<AppEnv>()

  // An editor asks for it while something waits: the workflow with all of it laid over.
  proposals.get('/:id/proposal', async (c) => {
    const [db, person, id] = [c.get('db'), personOf(c), c.req.param('id')]
    const [found, { proposal }, latest] = await Promise.all([
      workflowFor(db, person, id, 'edit'),
      store.assistantProposals.read(person.userId, id, null),
      db.getLatestGraph(id),
    ])
    if ('refused' in found) return c.json(NOT_FOUND, 404)
    const saved = latest && docOf(latest.ir)
    const changes = changesOf(proposal).filter((change) => change.state === 'waiting')
    if (!proposal || !saved || changes.length === 0) return c.json({ draft: null })
    const delta = deltaOf(proposal)
    const { runtime, ...doc } = withDelta(saved, delta)
    const { files: _files, ...settings } = runtime ?? {}
    const draft: AssistantProposedDraft = {
      revision: proposal.revision,
      graphHash: graphHash(latest.ir),
      ir: JSON.stringify({ ...doc, ...(runtime && { runtime: settings }) }),
      files: Object.entries(delta.files).map(([path, { file }]) => ({
        path,
        source: file?.source ?? null,
      })),
      changes: changes.map(({ at: _at, ...change }) => change),
    }
    return c.json({ draft })
  })

  proposals.post('/:id/proposal', zValidator('json', decisionSchema), async (c) => {
    const [db, person, workflowId] = [c.get('db'), personOf(c), c.req.param('id')]
    const { how, changes, revision, over } = c.req.valid('json')
    const found = await workflowFor(db, person, workflowId, 'edit')
    if ('refused' in found) return c.json({ error: found.refused }, 403)
    const decided = await decide(
      db,
      store.assistantProposals,
      { userId: person.userId, workflowId },
      callAs(c, found.workflow.projectId),
      { how, ids: changes, revision, over },
    )
    if (decided.ok) return c.body(null, 204)
    if ('refusal' in decided) {
      return c.json({ error: 'Nothing was changed', ...decided.refusal }, 409)
    }
    return c.json({ error: decided.error }, decided.status as 422)
  })

  return proposals
}
