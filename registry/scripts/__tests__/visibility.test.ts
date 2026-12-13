import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { configTabs, visibleFields, type ConfigSchema } from '@awaitstep/ir'
import { loadNodeSource, mergeDefinition } from '../lib/definition.js'

const NODES_DIR = join(import.meta.dirname, '..', '..', 'nodes')

async function mergedNode(id: string, version: string) {
  const source = await loadNodeSource(NODES_DIR, id)
  const entry = source.versions.find((candidate) => candidate.version === version)
  if (!entry?.overrides) throw new Error(`${id}@${version} has no overrides.json`)
  return mergeDefinition(source.base!, entry.overrides) as unknown as {
    configSchema: ConfigSchema
  }
}

describe('registry tabs and field visibility', () => {
  it('shows a Slack field only for the actions that use it, and keeps the saved value', async () => {
    const slack = await mergedNode('slack', '1.1.0')
    const data = { action: 'Send Message', channel: 'C1', text: 'hi', messageTs: '123.456' }

    const sending = visibleFields(slack, data)
    expect(Object.keys(sending)).toEqual(
      expect.arrayContaining(['action', 'channel', 'text', 'token']),
    )
    expect(Object.keys(sending)).not.toEqual(
      expect.arrayContaining(['messageTs', 'topic', 'postAt', 'emoji']),
    )

    const updating = visibleFields(slack, { ...data, action: 'Update Message' })
    expect(Object.keys(updating)).toContain('messageTs')
    expect(Object.keys(updating)).not.toContain('postAt')
    // Switching the action never clears the value: it is still on the node.
    expect(data.messageTs).toBe('123.456')
  })

  it('groups every version of every registry node into tabs', async () => {
    for (const id of await readdir(NODES_DIR)) {
      const source = await loadNodeSource(NODES_DIR, id)
      for (const version of source.versions) {
        const definition = mergeDefinition(source.base!, version.overrides!)
        const tabs = configTabs(definition.configSchema as ConfigSchema)
        expect(tabs.length, `${id}@${version.version}`).toBeGreaterThan(0)
        for (const tab of tabs) {
          expect(
            Object.keys(tab.fields).length,
            `${id}@${version.version} ${tab.id}`,
          ).toBeGreaterThan(0)
        }
      }
    }
  })

  it('leaves no "Used by:" description in base.json or overrides.json', async () => {
    for (const id of await readdir(NODES_DIR)) {
      const dir = join(NODES_DIR, id)
      const files = [join(dir, 'base.json')]
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) files.push(join(dir, entry.name, 'overrides.json'))
      }
      for (const file of files) {
        expect(await readFile(file, 'utf8'), file).not.toMatch(/Used by:/)
      }
    }
  })
})
