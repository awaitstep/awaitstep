import { beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { seedAcme, type SqliteApp } from './sqlite-app.js'
import { agentGrant, answerJson, callTool, createAgentApp } from './fixtures/mcp-agent.js'

// An agent app manages variables and the Library through MCP tools, each
// calling the API with the app's own token. These hold that a secret's value
// never comes back through any tool, that a write can't pass the grant or
// the person's role, and that the Library's guards reach the agent.

const SECRET = 'sk_live_do_not_show_7f3a'
const SALES = { level: 'workspace' as const, workspaceId: 'ws-sales' }

let h: SqliteApp
const call = (grant: string, name: string, args: Record<string, unknown> = {}) =>
  callTool(h, grant, name, args)

beforeEach(async () => {
  h = createAgentApp()
  await seedAcme(h)
  // Ama owns the organization; Dan is a project member, so an editor in its workspaces.
  await agentGrant(h, 'g-ama', SALES, 'full')
  await agentGrant(h, 'g-ama-read', SALES, 'read')
  await agentGrant(h, 'g-dan', SALES, 'full', 'u-dan')
  await agentGrant(h, 'g-ama-project', { level: 'project', projectId: 'p-101' }, 'full')
})

describe('variables', () => {
  it('sets a variable and a secret, changes one by name, and never shows the secret back', async () => {
    const answers: string[] = []
    const ok = async (name: string, args: Record<string, unknown> = {}) => {
      const answer = await call('g-ama', name, args)
      answers.push(answer.text)
      return answerJson(answer)
    }
    const region = await ok('set_variable', { name: 'REGION', value: 'eu-west-1' })
    expect(region).toMatchObject({ name: 'REGION', value: 'eu-west-1', level: 'workspace' })
    expect(
      await ok('set_variable', { name: 'STRIPE_KEY', value: SECRET, isSecret: true }),
    ).toMatchObject({ name: 'STRIPE_KEY', isSecret: true })

    // Set again by name: the same variable changes, and stays secret.
    await ok('set_variable', { name: 'STRIPE_KEY', value: `${SECRET}-rotated` })
    expect(await ok('set_variable', { name: 'REGION', value: 'us-east-1' })).toMatchObject({
      id: region.id,
      value: 'us-east-1',
    })
    // Listed by name, secrecy and level: no value, plain or secret.
    const listed = await call('g-ama', 'list_variables')
    expect(answerJson(listed).data).toEqual(
      expect.arrayContaining([
        { id: region.id, name: 'REGION', isSecret: false, level: 'workspace' },
        expect.objectContaining({ name: 'STRIPE_KEY', isSecret: true }),
      ]),
    )
    expect(listed.text).not.toContain('us-east-1')

    // A workflow there takes them by reference; shared ones show by name, secrecy and level only.
    const shared = await ok('list_workflow_variables', { id: 'wf-sales' })
    expect(shared.workflowVariables).toEqual([])
    expect(shared.shared).toEqual(
      expect.arrayContaining([
        { name: 'STRIPE_KEY', isSecret: true, level: 'workspace' },
        { name: 'REGION', isSecret: false, level: 'workspace' },
      ]),
    )
    // A secret goes in only when the person agreed to it.
    const names = ['STRIPE_KEY', 'REGION', 'NOPE']
    expect(await ok('use_shared_variables', { id: 'wf-sales', names })).toEqual({
      added: ['REGION'],
      secretsNotAgreed: ['STRIPE_KEY'],
      alreadyReferenced: [],
      hasOwnValue: [],
      notShared: ['NOPE'],
    })
    expect(
      await ok('use_shared_variables', { id: 'wf-sales', names, secrets: ['STRIPE_KEY'] }),
    ).toEqual({
      added: ['STRIPE_KEY'],
      secretsNotAgreed: [],
      alreadyReferenced: ['REGION'],
      hasOwnValue: [],
      notShared: ['NOPE'],
    })
    expect((await ok('list_workflow_variables', { id: 'wf-sales' })).workflowVariables).toEqual([
      { name: 'REGION', references: 'REGION' },
      { name: 'STRIPE_KEY', references: 'STRIPE_KEY' },
    ])

    for (const text of answers) expect(text).not.toContain(SECRET)
  })

  /** Ama saves the workflow's own variables in the dashboard. */
  async function ownVariables(envVars: { name: string; value: string; isSecret?: boolean }[]) {
    const saved = await h.app.request(
      '/api/workflows/wf-sales?projectId=p-101',
      h.as('u-ama', h.json({ envVars }, 'PATCH')),
    )
    expect(saved.status).toBe(200)
  }

  it('adds a reference beside a workflow’s own secret and value without changing either', async () => {
    await ownVariables([
      { name: 'OWN_SECRET', value: SECRET, isSecret: true },
      { name: 'REGION', value: 'eu-west-1' },
    ])
    // An old row stored with the SECRET_ prefix but no flag, as the skill warns of.
    const [row] = await h.db
      .select({ envVars: h.schema.workflows.envVars })
      .from(h.schema.workflows)
      .where(eq(h.schema.workflows.id, 'wf-sales'))
    const legacy = JSON.parse(row!.envVars!) as { name: string; value: string }[]
    await h.db
      .update(h.schema.workflows)
      .set({ envVars: JSON.stringify([...legacy, { name: 'SECRET_OLD', value: 'old' }]) })
      .where(eq(h.schema.workflows.id, 'wf-sales'))
    await call('g-ama', 'set_variable', { name: 'TOKEN', value: 't', isSecret: true })
    await call('g-ama', 'set_variable', { name: 'REGION', value: 'us-east-1' })

    expect(
      answerJson(
        await call('g-ama', 'use_shared_variables', {
          id: 'wf-sales',
          names: ['TOKEN', 'REGION'],
          secrets: ['TOKEN'],
        }),
      ),
    ).toEqual({
      added: ['TOKEN'],
      secretsNotAgreed: [],
      alreadyReferenced: [],
      hasOwnValue: ['REGION'],
      notShared: [],
    })
    const [after] = await h.db
      .select()
      .from(h.schema.workflows)
      .where(eq(h.schema.workflows.id, 'wf-sales'))
    const stored = await h.adapter.decodeWorkflowEnvVars({ ...after!, workspaceId: 'ws-sales' })
    expect(stored).toEqual([
      { name: 'OWN_SECRET', value: SECRET, isSecret: true },
      { name: 'REGION', value: 'eu-west-1', isSecret: false },
      { name: 'SECRET_OLD', value: 'old', isSecret: true },
      { name: 'TOKEN', value: '{{global.env.TOKEN}}', isSecret: false },
    ])
  })

  it('refuses a change to a workflow’s variables made against ones that changed since', async () => {
    await ownVariables([{ name: 'REGION', value: 'eu-west-1' }])
    const stale = await h.app.request(
      '/api/workflows/wf-sales?projectId=p-101',
      h.as(
        'u-ama',
        h.json({ envVars: [{ name: 'REGION', value: 'x' }], envVarsBase: '' }, 'PATCH'),
      ),
    )
    expect(stale.status).toBe(409)
  })

  it('sets a name at the place asked, leaving the same name at the project alone', async () => {
    await call('g-ama-project', 'set_variable', { name: 'REGION', value: 'eu-west-1' })
    const own = answerJson(await call('g-ama', 'set_variable', { name: 'REGION', value: 'us' }))
    expect(own).toMatchObject({ level: 'workspace', value: 'us' })
    const project = await h.app.request('/api/env-vars?projectId=p-101', h.as('u-ama'))
    expect((await project.json()).data).toEqual([
      expect.objectContaining({ name: 'REGION', value: 'eu-west-1', level: 'project' }),
    ])
  })

  it('shows a workflow’s own values by name only, never the value, from any tool', async () => {
    await ownVariables([{ name: 'PLAIN_TOKEN', value: 'looks-like-a-credential' }])
    const listed = await call('g-ama-read', 'list_workflow_variables', { id: 'wf-sales' })
    expect(answerJson(listed).workflowVariables).toEqual([{ name: 'PLAIN_TOKEN', ownValue: true }])
    const record = await call('g-ama-read', 'get_workflow', { id: 'wf-sales' })
    expect(answerJson(record).variables).toEqual([{ name: 'PLAIN_TOKEN', ownValue: true }])
    for (const answer of [listed, record]) {
      expect(answer.text).not.toContain('looks-like-a-credential')
    }
  })

  it('deletes a variable by id', async () => {
    const { id } = answerJson(await call('g-ama', 'set_variable', { name: 'OLD', value: 'x' }))
    expect(answerJson(await call('g-ama', 'delete_variable', { id }))).toEqual({ ok: true })
    expect(answerJson(await call('g-ama', 'list_variables')).data).toEqual([])
  })

  it('lets a read-only app list but not change, and never more than the person’s role', async () => {
    await call('g-ama', 'set_variable', { name: 'REGION', value: 'eu-west-1' })
    expect(answerJson(await call('g-ama-read', 'list_variables')).data).toHaveLength(1)
    const refused = await call('g-ama-read', 'set_variable', { name: 'REGION', value: 'x' })
    expect(refused).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 403') })
    // Dan's app holds every permission, but Dan can't manage this workspace's variables.
    const dan = await call('g-dan', 'set_variable', { name: 'DAN', value: 'x' })
    expect(dan).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 403') })
  })
})

describe('the Library', () => {
  async function createModule(slug: string) {
    return answerJson(
      await call('g-ama', 'create_library_item', { kind: 'module', name: slug, slug }),
    ) as { id: string; importPath: string }
  }

  it('creates a module, writes a file against the hash it read, and publishes it', async () => {
    const item = await createModule('format')
    expect(item.importPath).toBe('#modules/format')
    const read = await call('g-ama', 'get_library_item', { id: item.id })
    expect(
      answerJson(read)
        .files.map((f: { path: string }) => f.path)
        .sort(),
    ).toEqual(['index.ts', 'package.json'])

    // A new file in a folder; a write with no hash never replaces one.
    const source = 'export const shout = (s: string) => s.toUpperCase()\n'
    answerJson(
      await call('g-ama', 'write_library_file', { id: item.id, path: 'lib/shout.ts', source }),
    )
    const again = await call('g-ama', 'write_library_file', {
      id: item.id,
      path: 'lib/shout.ts',
      source: '',
    })
    expect(again).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 409') })

    const file = answerJson(
      await call('g-ama', 'read_library_file', { id: item.id, path: 'lib/shout.ts' }),
    )
    expect(file.source).toBe(source)
    const next = 'export const shout = (s: string) => `${s.toUpperCase()}!`\n'
    answerJson(
      await call('g-ama', 'write_library_file', {
        id: item.id,
        path: 'lib/shout.ts',
        source: next,
        baseHash: file.hash,
      }),
    )
    // The hash read before that write is stale now.
    const stale = await call('g-ama', 'write_library_file', {
      id: item.id,
      path: 'lib/shout.ts',
      source,
      baseHash: file.hash,
    })
    expect(stale).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 409') })

    expect(answerJson(await call('g-ama', 'check_library_item', { id: item.id }))).toMatchObject({
      problems: [],
    })
    answerJson(await call('g-ama', 'publish_library_item', { id: item.id }))
    expect(
      answerJson(await call('g-ama', 'get_library_item', { id: item.id })).item.latestVersion,
    ).toBe('1.0.0')
  })

  it('passes a refused publish’s problems to the agent', async () => {
    const item = await createModule('broken')
    const index = answerJson(
      await call('g-ama', 'read_library_file', { id: item.id, path: 'index.ts' }),
    )
    answerJson(
      await call('g-ama', 'write_library_file', {
        id: item.id,
        path: 'index.ts',
        source: "import { nope } from '#modules/missing'\nexport const x = nope\n",
        baseHash: index.hash,
      }),
    )
    const refused = await call('g-ama', 'publish_library_item', { id: item.id })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain('HTTP 422')
    expect(refused.text).toContain('missing')
  })

  it('refuses to delete an item another one imports, naming it, then deletes it once unused', async () => {
    const used = await createModule('shared')
    const user = await createModule('consumer')
    const index = answerJson(
      await call('g-ama', 'read_library_file', { id: user.id, path: 'index.ts' }),
    )
    answerJson(
      await call('g-ama', 'write_library_file', {
        id: user.id,
        path: 'index.ts',
        source: "export { hello } from '#modules/shared'\n",
        baseHash: index.hash,
      }),
    )
    const refused = await call('g-ama', 'delete_library_item', { id: used.id })
    expect(refused).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 409') })
    expect(refused.text).toContain('consumer')

    expect(answerJson(await call('g-ama', 'delete_library_item', { id: user.id }))).toEqual({
      deleted: true,
    })
    expect(answerJson(await call('g-ama', 'delete_library_item', { id: used.id }))).toEqual({
      deleted: true,
    })
  })

  it('deletes a file only against the hash it read, and never with a wildcard', async () => {
    const item = await createModule('format')
    const file = answerJson(
      await call('g-ama', 'read_library_file', { id: item.id, path: 'index.ts' }),
    )
    const wildcard = await call('g-ama', 'delete_library_file', {
      id: item.id,
      path: 'index.ts',
      baseHash: '*',
    })
    expect(wildcard.isError).toBe(true)
    answerJson(
      await call('g-ama', 'write_library_file', {
        id: item.id,
        path: 'index.ts',
        source: 'export const x = 1\n',
        baseHash: file.hash,
      }),
    )
    const stale = await call('g-ama', 'delete_library_file', {
      id: item.id,
      path: 'index.ts',
      baseHash: file.hash,
    })
    expect(stale).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 409') })
    const fresh = answerJson(
      await call('g-ama', 'read_library_file', { id: item.id, path: 'index.ts' }),
    )
    expect(
      answerJson(
        await call('g-ama', 'delete_library_file', {
          id: item.id,
          path: 'index.ts',
          baseHash: fresh.hash,
        }),
      ),
    ).toEqual({ deleted: true })
  })

  it('lets a read-only app list and read, but not create, write or delete', async () => {
    const item = await createModule('format')
    expect(answerJson(await call('g-ama-read', 'list_library')).items).toHaveLength(1)
    const file = answerJson(
      await call('g-ama-read', 'read_library_file', { id: item.id, path: 'index.ts' }),
    )
    const refusals = await Promise.all([
      call('g-ama-read', 'create_library_item', { kind: 'module', name: 'x' }),
      call('g-ama-read', 'write_library_file', {
        id: item.id,
        path: 'index.ts',
        source: '',
        baseHash: file.hash,
      }),
      call('g-ama-read', 'publish_library_item', { id: item.id }),
      call('g-ama-read', 'delete_library_file', {
        id: item.id,
        path: 'index.ts',
        baseHash: file.hash,
      }),
      call('g-ama-read', 'delete_library_item', { id: item.id }),
    ])
    for (const refused of refusals) {
      expect(refused).toMatchObject({ isError: true, text: expect.stringContaining('HTTP 403') })
    }
  })
})
