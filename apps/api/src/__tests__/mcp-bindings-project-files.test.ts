import { beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { presetPermissions } from '@awaitstep/ir'
import { CONNECTION_NOT_SERVING } from '../lib/deploy-prepare.js'
import { NEEDS_ONE_RESOURCE } from '../mcp/tools/deploy.js'
import { seedAcme, type SqliteApp } from './sqlite-app.js'
import { agentGrant, answerJson, callTool, createAgentApp, rpc } from './fixtures/mcp-agent.js'
import { BUILD_IR } from './fixtures/mcp-build-ir.js'

// An agent app maps a workflow's bindings and changes its project files
// through MCP tools, each calling the API with the app's own token. These
// hold that a mapping changes that binding alone, that a file is never
// overwritten blind, and that neither passes the grant or its permissions.

const SALES = { level: 'workspace' as const, workspaceId: 'ws-sales' }
const T = '2026-12-01T00:00:00.000Z'

let h: SqliteApp
const call = (grantId: string, name: string, args: Record<string, unknown> = {}) =>
  callTool(h, grantId, name, args)

/** An organization account; `added` puts it among Project 101's accounts. */
async function account(id: string, added: boolean) {
  const s = h.schema
  await h.db.insert(s.connections).values({
    id,
    organizationId: 'org-acme',
    createdBy: 'u-ama',
    provider: 'cloudflare',
    name: id,
    credentials: JSON.stringify({ accountId: 'a'.repeat(32), apiToken: 'tok' }),
    createdAt: T,
    updatedAt: T,
  })
  if (added) {
    await h.db
      .insert(s.projectConnections)
      .values({ projectId: 'p-101', connectionId: id, createdAt: T })
  }
}

/** The settings saved for wf-sales on an account, as stored; null with none. */
async function storedSettings(connectionId: string) {
  const [row] = await h.db
    .select({ config: h.schema.deploymentConfigs.config })
    .from(h.schema.deploymentConfigs)
    .where(eq(h.schema.deploymentConfigs.connectionId, connectionId))
  return row ? JSON.parse(row.config) : null
}

beforeEach(async () => {
  h = createAgentApp()
  await seedAcme(h)
  await agentGrant(h, 'g-full', SALES, 'full')
  await agentGrant(h, 'g-deploy-run', SALES, 'deploy-run')
  await agentGrant(h, 'g-read', SALES, 'read')
  // Everything but deleting a workflow's files.
  await agentGrant(h, 'g-no-delete', SALES, 'full')
  const grid = presetPermissions('workspace', 'full')
  await h.db
    .update(h.schema.apiKeys)
    .set({
      permissions: JSON.stringify({
        ...grid,
        workflows: grid.workflows!.filter((action) => action !== 'delete'),
      }),
    })
    .where(eq(h.schema.apiKeys.id, 'g-no-delete'))
  await account('c-acme', true)
  await account('c-elsewhere', false)
})

describe('the tool list', () => {
  it('marks the file and mapping writes so agent apps ask before each', async () => {
    const { result } = await rpc(h, 'g-full', 'tools/list', {})
    const hints = Object.fromEntries(
      (result!.tools as { name: string; annotations: Record<string, boolean> }[]).map((t) => [
        t.name,
        t.annotations,
      ]),
    )
    for (const name of ['list_project_files', 'read_project_file']) {
      expect(hints[name]).toEqual({ readOnlyHint: true, openWorldHint: false })
    }
    for (const name of [
      'write_project_file',
      'delete_project_file',
      'commit_project_files',
      'map_binding',
    ]) {
      expect(hints[name]).toEqual({
        readOnlyHint: false,
        destructiveHint: true,
        openWorldHint: false,
      })
    }
  })
})

describe('map_binding', () => {
  const kv = {
    id: 'wf-sales',
    connectionId: 'c-acme',
    name: 'CHAT_HISTORY',
    kind: 'kv',
    resourceId: 'namespace-1',
  }

  it('maps one binding and leaves the account’s other mappings and settings alone', async () => {
    // What a person set in the dashboard first: a route and another binding.
    const saved = await h.app.request(
      '/api/workflows/wf-sales/deploy-config/c-acme?projectId=p-101',
      h.as(
        'u-ama',
        h.json(
          {
            config: {
              routes: [{ pattern: 'example.com/*', zoneName: 'example.com' }],
              bindings: { ORDERS_DB: { kind: 'd1', resourceId: 'database-1' } },
            },
          },
          'PUT',
        ),
      ),
    )
    expect(saved.status).toBe(200)

    answerJson(await call('g-full', 'map_binding', kv))
    answerJson(
      await call('g-full', 'map_binding', {
        id: 'wf-sales',
        connectionId: 'c-acme',
        name: 'UPLOADS',
        kind: 'r2',
        resourceName: 'uploads-prod',
      }),
    )
    // The same name again replaces that mapping only.
    answerJson(await call('g-full', 'map_binding', { ...kv, resourceId: 'namespace-2' }))

    const preview = answerJson(
      await call('g-full', 'get_deploy_preview', { id: 'wf-sales', connectionId: 'c-acme' }),
    )
    expect(preview.config).toMatchObject({
      routes: [{ pattern: 'example.com/*', zoneName: 'example.com' }],
      bindings: {
        ORDERS_DB: { kind: 'd1', resourceId: 'database-1' },
        CHAT_HISTORY: { kind: 'kv', resourceId: 'namespace-2' },
        UPLOADS: { kind: 'r2', resourceName: 'uploads-prod' },
      },
    })
    // The settings form's layout is the dashboard's: an agent is not sent it.
    expect(preview).not.toHaveProperty('uiSchema')
    expect(Object.keys(preview).sort()).toEqual(['config', 'defaults', 'preview', 'provider'])
  })

  it.each([
    ['neither an id nor a name', {}],
    ['both an id and a name', { resourceId: 'namespace-1', resourceName: 'history' }],
  ])('refuses a mapping with %s and saves nothing', async (_what, resource) => {
    const refused = await call('g-full', 'map_binding', {
      id: 'wf-sales',
      connectionId: 'c-acme',
      name: 'CHAT_HISTORY',
      kind: 'kv',
      ...resource,
    })
    expect(refused).toEqual({ isError: true, text: NEEDS_ONE_RESOURCE })
    expect(await storedSettings('c-acme')).toBeNull()
  })

  it.each([
    // The API would drop this name while answering that it saved.
    ['a name the API drops', { name: '__proto__' }],
    // A save is recorded as `NAME=resource, …`: none of these may pass for another pair.
    ['a name that reads as two mappings', { name: 'A=1, ORDERS_DB' }],
    ['a resource that reads as two mappings', { resourceId: 'namespace-1, ORDERS_DB=database-9' }],
    ['a resource with a line break', { resourceId: 'namespace-1\nworkflow.deploy' }],
    ['a kind with a space', { kind: 'kv d1' }],
  ])('refuses %s and saves nothing', async (_what, over) => {
    const refused = await call('g-full', 'map_binding', { ...kv, ...over })
    expect(refused.isError).toBe(true)
    expect(await storedSettings('c-acme')).toBeNull()
  })

  it('refuses an account the project has not added, with the API’s reason', async () => {
    const refused = await call('g-full', 'map_binding', { ...kv, connectionId: 'c-elsewhere' })
    expect(refused).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 403') })
    expect(refused.text).toContain(CONNECTION_NOT_SERVING)
    expect(await storedSettings('c-elsewhere')).toBeNull()
  })

  it('reaches no account of another organization', async () => {
    await h.db.insert(h.schema.connections).values({
      id: 'c-globex',
      organizationId: 'org-globex',
      createdBy: 'u-cleo',
      provider: 'cloudflare',
      name: 'Globex',
      credentials: JSON.stringify({ accountId: 'b'.repeat(32), apiToken: 'tok' }),
      createdAt: T,
      updatedAt: T,
    })
    const refused = await call('g-full', 'map_binding', { ...kv, connectionId: 'c-globex' })
    expect(refused).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 404') })
    expect(await storedSettings('c-globex')).toBeNull()
  })

  it('never does more than the person who approved the app may', async () => {
    // Eve only views the Sales workspace: full access from her is still a viewer's.
    await agentGrant(h, 'g-eve', SALES, 'full', 'u-eve')
    const refused = await call('g-eve', 'map_binding', kv)
    expect(refused).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 403') })
    expect(await storedSettings('c-acme')).toBeNull()
  })

  it('needs the deploy permission, and reaches no workflow outside the grant', async () => {
    const readOnly = await call('g-read', 'map_binding', kv)
    expect(readOnly).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 403') })
    // wf-ops is in another workspace of the same project.
    const outside = await call('g-full', 'map_binding', { ...kv, id: 'wf-ops' })
    expect(outside.isError).toBe(true)
    expect(await storedSettings('c-acme')).toBeNull()

    // Deploy without write is enough: a mapping is a deploy setting.
    answerJson(await call('g-deploy-run', 'map_binding', kv))
    expect(await storedSettings('c-acme')).toMatchObject({
      bindings: { CHAT_HISTORY: { kind: 'kv', resourceId: 'namespace-1' } },
    })
  })
})

describe('project files', () => {
  const GREET = 'export const greet = (name: string) => `Hello ${name}`\n'

  async function built() {
    const created = answerJson(await call('g-full', 'create_workflow', { name: 'Order follow-up' }))
    answerJson(await call('g-full', 'save_workflow', { id: created.id, ir: BUILD_IR }))
    return created.id as string
  }

  const paths = async (grantId: string, id: string) =>
    (
      answerJson(await call(grantId, 'list_project_files', { id })) as {
        files: { path: string }[]
      }
    ).files.map((f) => f.path)

  it('writes a new file, changes it only against the hash it read, and lists it', async () => {
    const id = await built()
    const before = await paths('g-full', id)
    expect(before).not.toContain('lib/greet.ts')

    const path = 'lib/greet.ts'
    answerJson(await call('g-full', 'write_project_file', { id, path, source: GREET }))
    // A write with no hash never replaces a file.
    const blind = await call('g-full', 'write_project_file', { id, path, source: '' })
    expect(blind).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 409') })

    const file = answerJson(await call('g-full', 'read_project_file', { id, path }))
    expect(file.source).toBe(GREET)
    const next = 'export const greet = (name: string) => `Hi ${name}`\n'
    answerJson(
      await call('g-full', 'write_project_file', { id, path, source: next, baseHash: file.hash }),
    )
    // The hash read before that write is stale now: the file stays as it is.
    const stale = await call('g-full', 'write_project_file', {
      id,
      path,
      source: GREET,
      baseHash: file.hash,
    })
    expect(stale).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 409') })
    expect(answerJson(await call('g-full', 'read_project_file', { id, path })).source).toBe(next)
    expect(await paths('g-full', id)).toEqual([...before, path].sort())
  })

  it('checks the workflow with a file written since its last save', async () => {
    const id = await built()
    const clean = answerJson(await call('g-full', 'check_workflow', { id }))
    expect(clean.ok).toBe(true)
    answerJson(
      await call('g-full', 'write_project_file', {
        id,
        path: 'lib/broken.ts',
        source: "import { nope } from '#modules/missing'\nexport const x = nope\n",
      }),
    )
    const checked = await call('g-full', 'check_workflow', { id })
    expect(checked.text).toContain('missing')
    expect(JSON.parse(checked.text.replace(/^HTTP \d+: /, '')).ok).toBe(false)
  })

  it('keeps the files in the newest version only once they are committed', async () => {
    const id = await built()
    const path = 'lib/greet.ts'
    /** The files the newest version itself holds: what history and a rollback use. */
    const kept = async () => {
      const [row] = await h.db
        .select({ ir: h.schema.workflowVersions.ir })
        .from(h.schema.workflowVersions)
        .where(eq(h.schema.workflowVersions.workflowId, id))
      const files = (JSON.parse(row!.ir).runtime?.files ?? []) as { path: string }[]
      return files.map((f) => f.path)
    }
    answerJson(await call('g-full', 'write_project_file', { id, path, source: GREET }))
    expect(await kept()).not.toContain(path)

    const refused = await call('g-read', 'commit_project_files', { id })
    expect(refused).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 403') })
    expect(await kept()).not.toContain(path)

    answerJson(await call('g-full', 'commit_project_files', { id }))
    expect(await kept()).toContain(path)

    // Nothing to commit into before the first save.
    const early = await call('g-full', 'commit_project_files', { id: 'wf-sales' })
    expect(early).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 404') })
  })

  it('refuses a path that is generated, naming the rule', async () => {
    const id = await built()
    for (const path of ['worker.ts', 'steps/fetch_order.ts', 'awaitstep/runtime.ts']) {
      const refused = await call('g-full', 'write_project_file', { id, path, source: GREET })
      expect(refused, path).toMatchObject({
        isError: true,
        text: expect.stringContaining('HTTP 422'),
      })
    }
    const climbing = await call('g-full', 'write_project_file', {
      id,
      path: 'lib/../../wf-ops/files/x.ts',
      source: GREET,
    })
    expect(climbing.isError).toBe(true)
  })

  it('deletes a file only against the hash it read, and never with a wildcard', async () => {
    const id = await built()
    const path = 'lib/greet.ts'
    answerJson(await call('g-full', 'write_project_file', { id, path, source: GREET }))
    const file = answerJson(await call('g-full', 'read_project_file', { id, path }))

    const wildcard = await call('g-full', 'delete_project_file', { id, path, baseHash: '*' })
    expect(wildcard.isError).toBe(true)
    const noHash = await call('g-full', 'delete_project_file', { id, path })
    expect(noHash.isError).toBe(true)

    answerJson(
      await call('g-full', 'write_project_file', {
        id,
        path,
        source: 'export const greet = () => "Hi"\n',
        baseHash: file.hash,
      }),
    )
    const stale = await call('g-full', 'delete_project_file', { id, path, baseHash: file.hash })
    expect(stale).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 409') })

    const fresh = answerJson(await call('g-full', 'read_project_file', { id, path }))
    expect(
      answerJson(await call('g-full', 'delete_project_file', { id, path, baseHash: fresh.hash })),
    ).toEqual({ deleted: true })
    const gone = await call('g-full', 'read_project_file', { id, path })
    expect(gone).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 404') })
  })

  it('lets an app without write or delete read, and an app without delete write but not delete', async () => {
    const id = await built()
    const path = 'lib/greet.ts'
    answerJson(await call('g-full', 'write_project_file', { id, path, source: GREET }))

    for (const reader of ['g-read', 'g-deploy-run']) {
      expect(await paths(reader, id)).toContain(path)
      const file = answerJson(await call(reader, 'read_project_file', { id, path }))
      const refusals = await Promise.all([
        call(reader, 'write_project_file', { id, path: 'lib/new.ts', source: GREET }),
        call(reader, 'write_project_file', { id, path, source: '', baseHash: file.hash }),
        call(reader, 'delete_project_file', { id, path, baseHash: file.hash }),
      ])
      for (const refused of refusals) {
        expect(refused, reader).toMatchObject({
          isError: true,
          text: expect.stringContaining('HTTP 403'),
        })
      }
    }

    const file = answerJson(await call('g-no-delete', 'read_project_file', { id, path }))
    const written = answerJson(
      await call('g-no-delete', 'write_project_file', {
        id,
        path,
        source: 'export const greet = () => "Hi"\n',
        baseHash: file.hash,
      }),
    )
    const kept = await call('g-no-delete', 'delete_project_file', {
      id,
      path,
      baseHash: written.hash,
    })
    expect(kept).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 403') })
    expect(await paths('g-full', id)).toContain(path)
  })

  it('never writes, deletes or commits for a person who only views the workspace', async () => {
    const id = await built()
    const path = 'lib/greet.ts'
    answerJson(await call('g-full', 'write_project_file', { id, path, source: GREET }))
    // Eve only views the Sales workspace: full access from her is still a viewer's.
    await agentGrant(h, 'g-eve', SALES, 'full', 'u-eve')
    const file = answerJson(await call('g-eve', 'read_project_file', { id, path }))
    const refusals = await Promise.all([
      call('g-eve', 'write_project_file', { id, path: 'lib/new.ts', source: GREET }),
      call('g-eve', 'write_project_file', { id, path, source: '', baseHash: file.hash }),
      call('g-eve', 'delete_project_file', { id, path, baseHash: file.hash }),
      call('g-eve', 'commit_project_files', { id }),
    ])
    for (const refused of refusals) {
      expect(refused).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 403') })
    }
    expect(answerJson(await call('g-full', 'read_project_file', { id, path })).source).toBe(GREET)
    expect(await paths('g-full', id)).not.toContain('lib/new.ts')
  })

  it('reaches no workflow outside the grant', async () => {
    // wf-ops is in another workspace of the same project.
    await h.adapter.writeWorkflowFile({
      file: {
        id: 'f-ops',
        workflowId: 'wf-ops',
        path: 'lib/ops.ts',
        source: GREET,
        hash: '0'.repeat(16),
        size: GREET.length,
      },
      mode: 'create',
      limits: { maxFiles: 100, maxTotalBytes: 1_000_000 },
    })
    const refusals = await Promise.all([
      call('g-full', 'list_project_files', { id: 'wf-ops' }),
      call('g-full', 'read_project_file', { id: 'wf-ops', path: 'lib/ops.ts' }),
      call('g-full', 'write_project_file', { id: 'wf-ops', path: 'lib/new.ts', source: GREET }),
      call('g-full', 'write_project_file', {
        id: 'wf-ops',
        path: 'lib/ops.ts',
        source: '',
        baseHash: '0'.repeat(16),
      }),
      call('g-full', 'delete_project_file', {
        id: 'wf-ops',
        path: 'lib/ops.ts',
        baseHash: '0'.repeat(16),
      }),
      call('g-full', 'commit_project_files', { id: 'wf-ops' }),
    ])
    for (const refused of refusals) expect(refused.isError).toBe(true)
    expect(await h.adapter.listWorkflowFileSummaries('wf-ops')).toMatchObject([
      { path: 'lib/ops.ts', hash: '0'.repeat(16) },
    ])
  })
})
