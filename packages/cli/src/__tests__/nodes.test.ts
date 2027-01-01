import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RegistryBundleError, nodeChecksum, type RemoteNodeReader } from '@awaitstep/ir'
import {
  EMPTY_LOCK,
  LOCAL_DIR,
  addNode,
  installLocked,
  installedBundle,
  LOCK_FILE,
  lockText,
  readLock,
  writeLock,
  nodesBehind,
  nodesToInstall,
  parseLock,
  readNodeSpec,
  removeNode,
  schemaPathFrom,
  writeWorkflowSchema,
} from '../nodes.js'

const sum = (letter: string) => `sha256:${letter.repeat(64)}`

/** A node file as a registry serves it. */
const nodeJson = (id: string, version: string) => ({
  id,
  name: 'Slack',
  version,
  description: 'Send a message',
  category: 'Utilities',
  author: 'awaitstep',
  license: 'Apache-2.0',
  configSchema: {},
  outputSchema: {},
  providers: ['cloudflare'],
})

/** The checksum of the `slack` node at a version, with this code. */
const sumOf = (version: string, code: string) =>
  nodeChecksum(nodeJson('slack', version), { cloudflare: code })

/**
 * A registry that hands out the code it is told to per version (already
 * verified, as the real reader does), and counts the downloads.
 */
function registryOf(copies: Record<string, string>, latest = '1.1.0') {
  const downloads: string[] = []
  const source = async (id: string, version: string) => {
    downloads.push(`${id}@${version}`)
    const code = copies[version]
    if (!code) throw new RegistryBundleError('Couldn’t download it.', 'detail')
    const raw = nodeJson(id, version)
    const templates = { cloudflare: code }
    return { raw, templates, checksum: await nodeChecksum(raw, templates) }
  }
  const registry: RemoteNodeReader = {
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
    async getNodeBundle() {
      throw new Error('not used: the CLI keeps the verified files')
    },
    getNodeSource: source,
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
    const { registry } = registryOf({ '1.0.0': 'a', '1.1.0': 'b' })
    const { lock, outcome } = await addNode(registry, dir, EMPTY_LOCK, { id: 'slack' })
    expect(outcome).toEqual({ kind: 'installed', id: 'slack', version: '1.1.0' })
    expect(lock.nodes).toEqual({ slack: { version: '1.1.0', checksum: await sumOf('1.1.0', 'b') } })
    expect(await installedBundle(dir, 'slack', lock.nodes['slack']!)).not.toBeNull()
    expect(await readFile(join(dir, LOCAL_DIR, '.gitignore'), 'utf8')).toBe('*\n')
  })

  it('refuses a registry copy that is not the one the lock names, and writes nothing', async () => {
    const locked = {
      version: 1 as const,
      nodes: { slack: { version: '1.1.0', checksum: await sumOf('1.1.0', 'b') } },
    }
    const { registry } = registryOf({ '1.1.0': 'c' })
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
      nodes: { slack: { version: '1.0.0', checksum: await sumOf('1.0.0', 'a') } },
    }
    const { registry, downloads } = registryOf({ '1.0.0': 'a', '1.1.0': 'b' })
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
    const { registry } = registryOf({ '1.0.0': 'a', '1.1.0': 'b' })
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
    const { registry, downloads } = registryOf({ '1.1.0': 'b' })
    const { lock, outcome } = await addNode(registry, dir, EMPTY_LOCK, spec)
    expect(outcome.kind).toBe(kind)
    expect(lock).toBe(EMPTY_LOCK)
    expect(downloads).toEqual([])
  })

  it('removes a node from the lock and from this computer', async () => {
    const { registry } = registryOf({ '1.1.0': 'b' })
    const { lock } = await addNode(registry, dir, EMPTY_LOCK, { id: 'slack' })
    const entry = lock.nodes['slack']!
    const gone = await removeNode(dir, lock, 'slack')
    expect(gone).toEqual({ lock: EMPTY_LOCK, removed: true })
    expect(await installedBundle(dir, 'slack', entry)).toBeNull()
    expect((await removeNode(dir, gone.lock, 'slack')).removed).toBe(false)
  })

  it('does not count a file changed after the install as that node, and fetches it again', async () => {
    const { registry, downloads } = registryOf({ '1.1.0': 'b' })
    const { lock } = await addNode(registry, dir, EMPTY_LOCK, { id: 'slack' })
    const entry = lock.nodes['slack']!
    const file = join(dir, LOCAL_DIR, 'nodes', 'slack', '1.1.0', 'bundle.json')
    const kept = JSON.parse(await readFile(file, 'utf8')) as { templates: { cloudflare: string } }
    kept.templates.cloudflare = 'something else'
    await writeFile(file, JSON.stringify(kept))

    expect(await installedBundle(dir, 'slack', entry)).toBeNull()
    expect(await installLocked(registry, dir, lock)).toEqual([
      { kind: 'installed', id: 'slack', version: '1.1.0' },
    ])
    expect(downloads).toEqual(['slack@1.1.0', 'slack@1.1.0'])
    expect((await installedBundle(dir, 'slack', entry))?.templates.cloudflare).toBe('b')
  })

  it.each([
    ['text that isn’t JSON', '{'],
    ['a file without its definition', '{"templates":{}}'],
    ['another shape', '[]'],
    [
      'a key the checksum refuses to read',
      '{"definition":{"constructor":1},"templates":{"cloudflare":"b"}}',
    ],
  ])('counts %s as not installed, without failing', async (_name, text) => {
    const { registry } = registryOf({ '1.1.0': 'b' })
    const { lock } = await addNode(registry, dir, EMPTY_LOCK, { id: 'slack' })
    await writeFile(join(dir, LOCAL_DIR, 'nodes', 'slack', '1.1.0', 'bundle.json'), text)
    expect(await installedBundle(dir, 'slack', lock.nodes['slack']!)).toBeNull()
    await expect(writeWorkflowSchema(dir, lock)).resolves.toBeUndefined()
  })

  describe('with a link in the way', () => {
    let outside: string
    beforeEach(async () => {
      outside = await mkdtemp(join(tmpdir(), 'awaitstep-outside-'))
    })
    afterEach(() => rm(outside, { recursive: true, force: true }))

    it('writes nothing through a linked folder', async () => {
      await writeFile(join(outside, '.gitignore'), 'mine\n')
      await symlink(outside, join(dir, LOCAL_DIR))
      const { registry } = registryOf({ '1.1.0': 'b' })
      await expect(addNode(registry, dir, EMPTY_LOCK, { id: 'slack' })).rejects.toThrow(/link/i)
      await expect(writeWorkflowSchema(dir, EMPTY_LOCK)).rejects.toThrow(/link/i)
      expect(await readFile(join(outside, '.gitignore'), 'utf8')).toBe('mine\n')
    })

    it('does not delete what a linked nodes folder points at', async () => {
      const { registry } = registryOf({ '1.1.0': 'b' })
      const { lock } = await addNode(registry, dir, EMPTY_LOCK, { id: 'slack' })
      await rm(join(dir, LOCAL_DIR, 'nodes'), { recursive: true })
      await mkdir(join(outside, 'slack'))
      await writeFile(join(outside, 'slack', 'keep.txt'), 'mine')
      await symlink(outside, join(dir, LOCAL_DIR, 'nodes'))

      await expect(removeNode(dir, lock, 'slack')).rejects.toThrow(/link/i)
      await expect(installedBundle(dir, 'slack', lock.nodes['slack']!)).rejects.toThrow(/link/i)
      expect(await readFile(join(outside, 'slack', 'keep.txt'), 'utf8')).toBe('mine')
    })

    it('neither reads nor writes a linked lock file', async () => {
      await writeFile(join(outside, 'target.json'), 'mine')
      await symlink(join(outside, 'target.json'), join(dir, LOCK_FILE))
      await expect(readLock(dir)).rejects.toThrow(/link/i)
      await expect(writeLock(dir, EMPTY_LOCK)).rejects.toThrow(/link/i)
      expect(await readFile(join(outside, 'target.json'), 'utf8')).toBe('mine')
    })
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
