import { Hono } from 'hono'
import { z } from 'zod'
import { generatedCodeProblems, normalizeStepModules, stepModuleProblems } from '@awaitstep/codegen'
import type { NameSwitchChanges, NameSwitchDone, NameSwitchOffer } from '@awaitstep/ir'
import { nameSwitchChanges, nameSwitchOf, nameSwitchOffer } from '../lib/name-switch.js'
import { toWorkflowFileRows } from '../lib/project-files.js'
import { zValidator } from '../lib/validation.js'
import { persistVersion, readForSave, VERSION_CHANGED } from '../lib/version-save.js'
import { wideWorkflow } from '../lib/workflow-row.js'
import type { AppEnv } from '../types.js'

// An older workflow's names in code, switched to lowercase: the offer the
// editor makes, what it would change, and the switch itself, saved as a
// version like any other save. Session only and for those who may edit the
// workflow (the router): shaped for the dialog, so no access key is mapped here.

export const nameSwitch = new Hono<AppEnv>()

const switchSchema = z.object({
  /** The `graphHash` the list of changes was worked out from. */
  graphHash: z.string().min(1).max(64),
})

const NOTHING_TO_SWITCH = 'This workflow already has lowercase names in code'

nameSwitch.get('/:workflowId/page/name-switch', async (c) => {
  const read = await c.get('db').getNameSwitchRead(c.req.param('workflowId'))
  return c.json(nameSwitchOffer(read, c.get('workflow')?.kind) satisfies NameSwitchOffer)
})

nameSwitch.get('/:workflowId/page/name-switch/changes', async (c) => {
  const db = c.get('db')
  const workflowId = c.req.param('workflowId')
  const [read, files] = await Promise.all([
    db.getNameSwitchRead(workflowId),
    db.listWorkflowFiles(workflowId),
  ])
  const changes = nameSwitchChanges(read, c.get('workflow')?.kind, files)
  if (!changes) return c.json({ error: NOTHING_TO_SWITCH }, 409)
  return c.json(changes satisfies NameSwitchChanges)
})

nameSwitch.post('/:workflowId/page/name-switch/keep', async (c) => {
  await c.get('db').keepOlderNames(c.req.param('workflowId'))
  return c.body(null, 204)
})

nameSwitch.post('/:workflowId/page/name-switch', zValidator('json', switchSchema), async (c) => {
  const db = c.get('db')
  const workflowId = c.req.param('workflowId')
  const { graphHash } = c.req.valid('json')
  // What the save is judged against and the workflow's own columns, in one round.
  const [reads, workflow] = await Promise.all([readForSave(db, workflowId), wideWorkflow(c)])
  if (!workflow || !reads.latest) return c.json({ error: 'Workflow not found' }, 404)
  const change = nameSwitchOf(reads.latest.ir, c.get('workflow')?.kind, reads.files)
  if (!change) return c.json({ error: NOTHING_TO_SWITCH }, 409)
  // Judged as a save is: a document its generated code could not run as is refused.
  const switched = normalizeStepModules(change.document)
  const problems = [...stepModuleProblems(switched), ...generatedCodeProblems(switched)]
  if (problems.length > 0) return c.json({ error: 'Invalid IR', details: problems }, 400)
  // A version that carries its project files while the table has none (an
  // import never opened since) puts them in the table with this save, as a
  // save does: the version written is folded from the table.
  const carried = reads.files.length === 0 ? (change.document.runtime?.files ?? []) : []
  // Written only while the latest graph is still the one the list was made from.
  const result = await persistVersion(
    db,
    {
      workflowId,
      ir: switched,
      userId: c.get('userId'),
      baseGraphHash: graphHash,
      // The version before stays, with its older names: it is the way back.
      asNewVersion: true,
      seeds: toWorkflowFileRows(workflowId, carried),
      legacyTriggerCode: workflow.triggerCode,
    },
    reads,
  )
  if (result.status === 409) {
    const { currentVersionId, currentGraphHash } = result
    return c.json({ error: VERSION_CHANGED, currentVersionId, currentGraphHash }, 409)
  }
  return c.json(
    {
      version: result.version.version,
      graphHash: result.graphHash,
      review: change.review,
    } satisfies NameSwitchDone,
    result.status,
  )
})
