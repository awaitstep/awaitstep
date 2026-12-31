import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RegistryBundleError, type NodeBundle, type RemoteNodeRegistry } from '@awaitstep/ir'
import {
  EMPTY_LOCK,
  LOCAL_DIR,
  addNode,
  installLocked,
  installedBundle,
  lockText,
  nodesBehind,
  nodesToInstall,
  parseLock,
  readNodeSpec,
  removeNode,
  schemaPathFrom,
  writeWorkflowSchema,
} from '../nodes.js'

const sum = (letter: string) => `sha256:${letter.repeat(64)}`

/** A registry that hands out what it is told to, and counts the downloads. */
function registryOf(copies: Record<string, string>, latest = '1.1.0') {
  const downloads: string[] = []
  const registry: RemoteNodeRegistry = {
    async getIndex() {
      return {
        version: 1,
        generatedAt: '',
        nodes: [
          {
            id: 'slack',
            name: 'Slack',
            description: '',
            category: 'Chat',
            tags: [],
            author: '',
            license: '',
            providers: [],
            latest,
            versions: Object.keys(copies).map((version) => ({
              version,
              checksum: '',
              publishedAt: '',
            })),
          },
        ],
      }
    },
    async getNodeBundle(id, version) {
      downloads.push(`${id}@${version}`)
      const checksum = copies[version]
      if (!checksum) throw new RegistryBundleError('Couldn’t download it.', 'detail')
      return {
        definition: { id, name: 'Slack', version },
        templates: {},
        bundledAt: '',
        checksum,
      } as unknown as NodeBundle
    },
  }
  return { registry, downloads }
}

describe('nodes installed in a repository', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'awaitstep-nodes-'))
  })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  it('installs the registry’s latest and names its version and checksum in the lock', async () => {
    const { registry } = registryOf({ '1.0.0': sum('a'), '1.1.0': sum('b') })
    const { lock, outcome } = await addNode(registry, dir, EMPTY_LOCK, { id: 'slack' })
    expect(outcome).toEqual({ kind: 'installed', id: 'slack', version: '1.1.0' })
    expect(lock.nodes).toEqual({ slack: { version: '1.1.0', checksum: sum('b') } })
    expect(await installedBundle(dir, 'slack', lock.nodes['slack']!)).not.toBeNull()
    expect(await readFile(join(dir, LOCAL_DIR, '.gitignore'), 'utf8')).toBe('*\n')
  })

  it('refuses a registry copy that is not the one the lock names, and writes nothing', async () => {
    const locked = {
      version: 1 as const,
      nodes: { slack: { version: '1.1.0', checksum: sum('b') } },
    }
    const { registry } = registryOf({ '1.1.0': sum('c') })
    const added = await addNode(registry, dir, locked, { id: 'slack', version: '1.1.0' })
    expect(added.outcome).toEqual({ kind: 'differs', id: 'slack', version: '1.1.0' })
    expect(added.lock).toBe(locked)
    expect(await installLocked(registry, dir, locked)).toEqual([
      { kind: 'differs', id: 'slack', version: '1.1.0' },
    ])
    expect(await installedBundle(dir, 'slack', locked.nodes.slack)).toBeNull()
  })

  it('brings back what the lock names on another computer, without changing the lock', async () => {
    const locked = {
      version: 1 as const,
      nodes: { slack: { version: '1.0.0', checksum: sum('a') } },
    }
    const { registry, downloads } = registryOf({ '1.0.0': sum('a'), '1.1.0': sum('b') })
    expect(await installLocked(registry, dir, locked)).toEqual([
      { kind: 'installed', id: 'slack', version: '1.0.0' },
    ])
    // A second run finds it here and downloads nothing.
    expect(await installLocked(registry, dir, locked)).toEqual([
      { kind: 'same', id: 'slack', version: '1.0.0' },
    ])
    expect(downloads).toEqual(['slack@1.0.0'])
  })

  it('moves to another version only when one is asked for, and says which it replaced', async () => {
    const { registry } = registryOf({ '1.0.0': sum('a'), '1.1.0': sum('b') })
    const first = await addNode(registry, dir, EMPTY_LOCK, { id: 'slack', version: '1.0.0' })
    const again = await addNode(registry, dir, first.lock, { id: 'slack', version: '1.0.0' })
    expect(again.outcome.kind).toBe('same')
    const next = await addNode(registry, dir, first.lock, { id: 'slack' })
    expect(next.outcome).toEqual({
      kind: 'installed',
      id: 'slack',
      version: '1.1.0',
      from: '1.0.0',
    })
  })

  it.each([
    ['a node the registry doesn’t list', { id: 'nope' }, 'unknown'],
    ['a version the registry doesn’t list', { id: 'slack', version: '9.9.9' }, 'unknown'],
  ])('leaves the lock alone for %s', async (_name, spec, kind) => {
    const { registry, downloads } = registryOf({ '1.1.0': sum('b') })
    const { lock, outcome } = await addNode(registry, dir, EMPTY_LOCK, spec)
    expect(outcome.kind).toBe(kind)
    expect(lock).toBe(EMPTY_LOCK)
    expect(downloads).toEqual([])
  })

  it('removes a node from the lock and from this computer', async () => {
    const { registry } = registryOf({ '1.1.0': sum('b') })
    const { lock } = await addNode(registry, dir, EMPTY_LOCK, { id: 'slack' })
    const entry = lock.nodes['slack']!
    const gone = await removeNode(dir, lock, 'slack')
    expect(gone).toEqual({ lock: EMPTY_LOCK, removed: true })
    expect(await installedBundle(dir, 'slack', entry)).toBeNull()
    expect((await removeNode(dir, gone.lock, 'slack')).removed).toBe(false)
  })
})

describe('the lock file', () => {
  it('is written with its nodes in order, and reads back the same', () => {
    const lock = {
      version: 1 as const,
      nodes: {
        slack: { version: '1.1.0', checksum: sum('b') },
        airtable: { version: '2.0.0', checksum: sum('a') },
      },
    }
    const text = lockText(lock)
    expect(text.indexOf('airtable')).toBeLessThan(text.indexOf('slack'))
    expect(parseLock(text)).toEqual({ lock })
  })

  it.each([
    ['text that isn’t JSON', '{'],
    [
      'a checksum that isn’t one',
      '{"version":1,"nodes":{"slack":{"version":"1.0.0","checksum":"x"}}}',
    ],
    [
      'an id that would leave the folder',
      `{"version":1,"nodes":{"../x":{"version":"1.0.0","checksum":"${sum('a')}"}}}`,
    ],
    ['a newer format', '{"version":2,"nodes":{}}'],
  ])('refuses %s', (_name, text) => {
    expect(parseLock(text)).toHaveProperty('problem')
  })

  it('counts a missing file as no nodes', () => {
    expect(parseLock(null)).toEqual({ lock: EMPTY_LOCK })
  })
})

describe('a node as typed', () => {
  it.each([
    ['slack', { id: 'slack' }],
    ['slack@1.1.0', { id: 'slack', version: '1.1.0' }],
  ])('reads %s', (typed, spec) => {
    expect(readNodeSpec(typed)).toEqual(spec)
  })

  it.each(['Slack', '../slack', 'slack@latest', 'slack@1.0.0@2', '', '@1.0.0'])(
    'refuses %s',
    (typed) => {
      expect(readNodeSpec(typed)).toHaveProperty('problem')
    },
  )
})

describe('the nodes pulled workflows use', () => {
  const lock = { version: 1 as const, nodes: { slack: { version: '1.0.0', checksum: sum('a') } } }

  it('names what is neither built in nor installed, at the newest version in use', () => {
    const graphs = [
      {
        nodes: [
          { type: 'step', version: '1.0.0' },
          { type: 'http_request', version: '1.0.0' },
          { type: 'slack', version: '1.1.0' },
          { type: 'stripe', version: '1.2.0' },
        ],
      },
      {
        nodes: [
          { type: 'stripe', version: '1.10.0' },
          { type: 'airtable', version: '2.0.0' },
        ],
      },
    ]
    expect(nodesToInstall(graphs, lock)).toEqual([
      { id: 'airtable', version: '2.0.0' },
      { id: 'stripe', version: '1.10.0' },
    ])
  })

  it('names an installed node a workflow uses at a newer version than the lock has', () => {
    const graphs = [
      {
        nodes: [
          { type: 'slack', version: '1.2.0' },
          { type: 'stripe', version: '3.0.0' },
        ],
      },
      {
        nodes: [
          { type: 'slack', version: '1.10.0' },
          { type: 'slack', version: '0.9.0' },
        ],
      },
    ]
    expect(nodesBehind(graphs, lock)).toEqual([{ id: 'slack', uses: '1.10.0', has: '1.0.0' }])
    expect(nodesBehind([{ nodes: [{ type: 'slack', version: '1.0.0' }] }], lock)).toEqual([])
  })

  it('leaves out a kind or version that could not name a registry node', () => {
    const graphs = [
      {
        nodes: [
          { type: '../x', version: '1.0.0' },
          { type: 'stripe' },
          { type: 'jira', version: 'x' },
        ],
      },
    ]
    expect(nodesToInstall(graphs, lock)).toEqual([])
  })
})

describe('the schema file', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'awaitstep-schema-'))
  })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  it('knows the built-in nodes with nothing installed, and is named by a path from the folder', async () => {
    await writeWorkflowSchema(dir, EMPTY_LOCK)
    const flow = join(dir, 'flows', 'acme', 'sales', 'eu', 'order-paid')
    const path = schemaPathFrom(dir, flow)
    expect(path).toBe('../../../../../.awaitstep/schemas/workflow.json')
    const schema = JSON.parse(await readFile(join(flow, path), 'utf8')) as { title: string }
    expect(schema.title).toBe('AwaitStep workflow')
    expect(JSON.stringify(schema)).toContain('http_request')
  })
})
