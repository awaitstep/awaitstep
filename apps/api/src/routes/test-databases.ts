import { Hono, type Context } from 'hono'
import { z } from 'zod'
import type { AuditEventCode } from '@awaitstep/ir'
import { recordAudit } from '../lib/audit.js'
import { zValidator } from '../lib/validation.js'
import type { AppEnv } from '../types.js'

// The database a binding connects to in the workflow's test sessions. Written
// from the dashboard's Bindings list by an Editor (the router's `edit` gate)
// and never sent back: a page learns only which bindings have one.

const MAX_CONNECTION_LENGTH = 4_096

const bindingParam = z.object({
  workflowId: z.string(),
  binding: z
    .string()
    .max(128)
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Not a binding name'),
})

const setSchema = z.object({
  connectionString: z
    .string()
    .trim()
    .min(1, 'Enter a connection string')
    .max(MAX_CONNECTION_LENGTH, 'That connection string is too long'),
})

export const testDatabases = new Hono<AppEnv>()

async function auditChange(c: Context<AppEnv>, event: AuditEventCode, binding: string) {
  const workflow = c.get('workflow')!
  await recordAudit(c, {
    event,
    facts: { name: workflow.name, change: binding },
    projectId: workflow.projectId,
    workspaceId: workflow.workspaceId,
  })
}

testDatabases.put(
  '/:workflowId/test-databases/:binding',
  zValidator('param', bindingParam),
  zValidator('json', setSchema),
  async (c) => {
    const support = c.get('testSessionRunner')?.testDatabases
    if (!support) return c.json({ error: 'Test sessions here need no test database' }, 409)
    const { binding } = c.req.valid('param')
    const { connectionString } = c.req.valid('json')
    const problem = support.problem(connectionString)
    if (problem) return c.json({ error: problem }, 422)
    await c.get('db').setTestDatabase({
      workflowId: c.get('workflow')!.id,
      binding,
      connection: connectionString,
      updatedBy: c.get('userId'),
    })
    await auditChange(c, 'test_database.set', binding)
    return c.body(null, 204)
  },
)

testDatabases.delete(
  '/:workflowId/test-databases/:binding',
  zValidator('param', bindingParam),
  async (c) => {
    const { binding } = c.req.valid('param')
    const removed = await c.get('db').removeTestDatabase(c.get('workflow')!.id, binding)
    if (removed) await auditChange(c, 'test_database.remove', binding)
    return c.body(null, 204)
  },
)
