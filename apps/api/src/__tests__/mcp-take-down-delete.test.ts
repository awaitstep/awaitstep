import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { presetPermissions, STILL_DEPLOYED_REASONS } from '@awaitstep/ir'
import type * as ProviderResolver from '../lib/provider-resolver.js'
import { UNLOCK_BY_PERSON } from '../routes/versions.js'
import type { SqliteApp } from './sqlite-app.js'
import { seedAcme } from './sqlite-app.js'
import { agentGrant, answerJson, callTool, createAgentApp, rpc } from './fixtures/mcp-agent.js'

// An agent app takes a workflow down and deletes it through the MCP tools,
// within the same refusals as the dashboard: a locked live version stops both,
// a deployed workflow can't be deleted, and only a person unlocks a version.

const destroyed: string[] = []

vi.mock('../lib/provider-resolver.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ProviderResolver>()
  return {
    ...actual,
    resolveProvider: (...args: Parameters<typeof actual.resolveProvider>) => {
      const adapter = actual.resolveProvider(...args)
      return new Proxy(adapter, {
        get(target, property, receiver) {
          if (property === 'destroy') {
            return async (name: string) => {
              destroyed.push(name)
              return { success: true }
            }
          }
          const value = Reflect.get(target, property, receiver)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
})

const SALES = { level: 'workspace' as const, workspaceId: 'ws-sales' }
const T = '2026-12-01T00:00:00.000Z'

let h: SqliteApp
const call = (grantId: string, name: string, args: Record<string, unknown> = {}) =>
  callTool(h, grantId, name, args)

/** wf-sales live on Acme's account c-acme with version 1, locked or not. */
async function deployed({ locked = false } = {}) {
  const s = h.schema
  await h.db.insert(s.connections).values({
    id: 'c-acme',
    organizationId: 'org-acme',
    createdBy: 'u-ama',
    provider: 'cloudflare',
    name: 'Acme',
    credentials: JSON.stringify({ accountId: 'a'.repeat(32), apiToken: 'tok' }),
    createdAt: T,
    updatedAt: T,
  })
  await h.db.insert(s.workflowVersions).values({
    id: 'v-sales-1',
    workflowId: 'wf-sales',
    version: 1,
    ir: '{}',
    locked: locked ? 1 : 0,
    createdAt: T,
  })
  await h.db
    .update(s.workflows)
    .set({ currentVersionId: 'v-sales-1' })
    .where(eq(s.workflows.id, 'wf-sales'))
  await h.db.insert(s.deployments).values({
    id: 'd-sales',
    workflowId: 'wf-sales',
    versionId: 'v-sales-1',
    versionNumber: 1,
    connectionId: 'c-acme',
    serviceName: 'svc',
    status: 'success',
    createdAt: T,
  })
}

async function deploymentStatus() {
  const [row] = await h.db
    .select({ status: h.schema.deployments.status })
    .from(h.schema.deployments)
    .where(eq(h.schema.deployments.id, 'd-sales'))
  return row?.status
}

async function workflowExists() {
  const rows = await h.db
    .select({ id: h.schema.workflows.id })
    .from(h.schema.workflows)
    .where(eq(h.schema.workflows.id, 'wf-sales'))
  return rows.length === 1
}

beforeEach(async () => {
  destroyed.length = 0
  h = createAgentApp()
  await seedAcme(h)
  await agentGrant(h, 'g-full', SALES, 'full')
  await agentGrant(h, 'g-deploy-run', SALES, 'deploy-run')
  await agentGrant(h, 'g-read', SALES, 'read')
})

describe('take_down_workflow and delete_workflow', () => {
  it('are marked so agent apps ask before either runs', async () => {
    const { result } = await rpc(h, 'g-full', 'tools/list', {})
    const hints = Object.fromEntries(
      (result!.tools as { name: string; annotations: Record<string, boolean> }[]).map((t) => [
        t.name,
        t.annotations,
      ]),
    )
    expect(hints.take_down_workflow).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: true,
    })
    expect(hints.delete_workflow).toMatchObject({ readOnlyHint: false, destructiveHint: true })
  })

  it('takes a workflow down, refuses to delete it while deployed, then deletes it', async () => {
    await deployed()
    const early = await call('g-full', 'delete_workflow', { id: 'wf-sales' })
    expect(early).toMatchObject({ isError: true })
    expect(early.text).toContain('HTTP 409')
    expect(early.text).toContain(STILL_DEPLOYED_REASONS.workflow)
    expect(await workflowExists()).toBe(true)

    answerJson(
      await call('g-full', 'take_down_workflow', { id: 'wf-sales', connectionId: 'c-acme' }),
    )
    expect(destroyed).toEqual(['awaitstep-wf-sales'])
    expect(await deploymentStatus()).toBe('taken_down')

    expect(answerJson(await call('g-full', 'delete_workflow', { id: 'wf-sales' }))).toEqual({
      ok: true,
    })
    expect(await workflowExists()).toBe(false)
  })

  it('refuses both while the live version is locked, without touching the account', async () => {
    await deployed({ locked: true })
    const takeDown = await call('g-full', 'take_down_workflow', {
      id: 'wf-sales',
      connectionId: 'c-acme',
    })
    expect(takeDown).toMatchObject({ isError: true })
    expect(takeDown.text).toContain('HTTP 400')
    expect(takeDown.text).toContain('is locked')
    expect(destroyed).toEqual([])
    expect(await deploymentStatus()).toBe('success')

    const remove = await call('g-full', 'delete_workflow', { id: 'wf-sales' })
    expect(remove.text).toContain('HTTP 400')
    expect(await workflowExists()).toBe(true)
  })

  it('names the callers a delete breaks that the app may see, and counts the rest', async () => {
    await h.seed.workflow('wf-sales-2', 'p-101', 'ws-sales', 'Also in sales')
    await h.db.insert(h.schema.workflowCalls).values([
      { callerWorkflowId: 'wf-sales-2', targetWorkflowId: 'wf-sales' },
      { callerWorkflowId: 'wf-ops', targetWorkflowId: 'wf-sales' },
    ])
    expect(answerJson(await call('g-full', 'delete_workflow', { id: 'wf-sales' }))).toEqual({
      ok: true,
      brokenCallers: { count: 2, first: ['Also in sales'] },
    })
  })

  it.each([
    ['g-read', 'take_down_workflow'],
    ['g-read', 'delete_workflow'],
    ['g-deploy-run', 'delete_workflow'],
  ])('refuses %s calling %s', async (grantId, tool) => {
    await deployed()
    const answer = await call(grantId, tool, { id: 'wf-sales', connectionId: 'c-acme' })
    expect(answer).toMatchObject({ isError: true })
    expect(answer.text).toContain('HTTP 403')
    expect(destroyed).toEqual([])
    expect(await workflowExists()).toBe(true)
  })

  it('lets a deploy-and-run app take a workflow down', async () => {
    await deployed()
    answerJson(
      await call('g-deploy-run', 'take_down_workflow', { id: 'wf-sales', connectionId: 'c-acme' }),
    )
    expect(await deploymentStatus()).toBe('taken_down')
  })
})

describe('unlocking a version', () => {
  const url = '/api/workflows/wf-sales/versions/v-sales-1?projectId=p-101'

  // An access key and an agent app's own token, both able to write workflows there.
  it.each([
    [
      'an access key',
      async () =>
        (
          await h.seed.key(
            'k-sales',
            'u-ama',
            { level: 'workspace', projectId: 'p-101', workspaceId: 'ws-sales' },
            presetPermissions('workspace', 'full'),
          )
        ).headers,
    ],
    [
      'an agent app',
      async () => ({
        authorization: 'Bearer agent-g-full',
        'content-type': 'application/json',
      }),
    ],
  ])('is refused for %s, which can still lock one; a person unlocks it', async (_, headersOf) => {
    await deployed({ locked: true })
    const headers = await headersOf()
    const asCaller = (locked: boolean) =>
      h.app.request(url, { headers, method: 'PATCH', body: JSON.stringify({ locked }) })

    const unlock = await asCaller(false)
    expect(unlock.status).toBe(403)
    expect((await unlock.json()).error).toBe(UNLOCK_BY_PERSON)
    expect((await asCaller(true)).status).toBe(200)

    const byPerson = await h.app.request(url, h.as('u-ama', h.json({ locked: false }, 'PATCH')))
    expect(byPerson.status).toBe(200)
    expect((await byPerson.json()).locked).toBeFalsy()
  })
})
