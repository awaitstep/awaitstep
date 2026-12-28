import { describe, expect, it } from 'vitest'
import type { GeneratedBundle } from '@awaitstep/codegen'
import type { WorkflowIR } from '@awaitstep/ir'
import { buildDevWorkspaceFiles } from '../../dev-workspace.js'
import { hyperdriveTestDatabases } from '../../test-sessions/test-databases.js'

const CONNECTION = 'postgres://app:pw@db.example.com:5432/shop?sslmode=require'

const ir = {
  metadata: { name: 'T', version: 1, createdAt: '', updatedAt: '' },
  entryNodeId: 'n1',
  nodes: [
    {
      id: 'n1',
      type: 'step',
      name: 'n1',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: { code: 'return [env.HYPERDRIVE.connectionString, await env.MY_KV.get("a")]' },
    },
  ],
  edges: [],
} as unknown as WorkflowIR

const bundle: GeneratedBundle = {
  entry: 'worker.ts',
  entryClass: 'Flow',
  files: [{ path: 'worker.ts', source: 'export class Flow {}', role: 'entry' }],
}

describe('hyperdriveTestDatabases', () => {
  it('needs one for Hyperdrive alone', () => {
    expect(hyperdriveTestDatabases.needed(ir)).toEqual([{ name: 'HYPERDRIVE', kind: 'hyperdrive' }])
  })

  it.each([
    CONNECTION,
    'postgresql://app:p%40ss@10.0.1.25:7800/mydb',
    'postgres://app:50%25off@db.example.com/shop',
    'mysql://app:pw@db.example.com:3306/shop',
    'mysql://app:pw@db.example.com/shop?ssl-mode=REQUIRED',
    'postgres://app:pw@db.example.com/shop?sslmode=verify-full&channel_binding=require',
  ])('takes %s', (connection) => {
    expect(hyperdriveTestDatabases.problem(connection)).toBeNull()
  })

  it.each([
    ['db.example.com', /Postgres or MySQL/],
    ['https://app:pw@db.example.com/shop', /Postgres or MySQL/],
    ['postgres://app:pw@/shop', /Postgres or MySQL|host/],
    ['postgres://db.example.com/shop', /user name/],
    ['postgres://app@db.example.com/shop', /password/],
    [
      'postgres://app:pw@db.example.com/shop?sslmode=verify-ca&sslrootcert=/etc/passwd',
      /sslrootcert/,
    ],
    ['postgres://app:pw@db.example.com/shop?SSLROOTCERT=/etc/passwd', /sslrootcert/],
    ['postgres://app:pw@db.example.com/shop?sslmode=requierd', /Use sslmode/],
    ['postgres://app:pw@db.example.com/shop?sslmode=require&sslmode=no', /Use sslmode/],
    ['postgres://app:pw@db.example.com/shop?ssl=true', /sslmode=require/],
    ['mysql://app:pw@db.example.com/shop?ssl-mode=require', /Use ssl-mode/],
    ['postgres://app:50%off@db.example.com/shop', /URL-encoded/],
    ['postgres://a%pp:pw@db.example.com/shop', /URL-encoded/],
    ['postgres://app:pw@db.example.com/sh%op', /URL-encoded/],
    ['postgres://app:pw@db.example.com:5432', /database name/],
    ['postgres://app:pw@db.example.com:5432/', /database name/],
  ])('refuses %s, which wrangler dev would not start on', (connection, reason) => {
    expect(hyperdriveTestDatabases.problem(connection)).toMatch(reason)
  })

  it('writes each into the config wrangler dev reads, a file kept as a secret', async () => {
    const files = await buildDevWorkspaceFiles(
      bundle,
      { workflowId: 'wf-1', workflowName: 'T', ir },
      { token: 'test-token-0123456789', testDatabases: { HYPERDRIVE: CONNECTION } },
    )
    const config = files.find((file) => file.path === 'wrangler.json')!
    expect(config.secret).toBe(true)
    expect(JSON.parse(config.content).hyperdrive).toEqual([
      { binding: 'HYPERDRIVE', id: 'local-hyperdrive', localConnectionString: CONNECTION },
    ])
  })
})
