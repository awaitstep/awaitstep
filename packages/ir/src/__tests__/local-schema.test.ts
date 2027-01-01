import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ajv } from 'ajv'
import { describe, expect, it } from 'vitest'
import { bundledNodeDefinitions } from '../bundled-nodes/index.js'
import { toLocalFiles } from '../local-files.js'
import { nodeInputsSchema, workflowFileSchema } from '../local-schema.js'
import type { NodeDefinition } from '../node-definition.js'
import type { ArtifactIR } from '../types.js'

const REPO = join(import.meta.dirname, '../../../..')
const EXAMPLE_DIRS = [
  'packages/ir/src/__tests__/fixtures',
  'skills/awaitstep-workflows/references/examples',
  'skills/awaitstep-functions/references/examples',
  'skills/awaitstep-n8n/references/examples',
]

function documents(): [string, ArtifactIR][] {
  return EXAMPLE_DIRS.flatMap((dir) =>
    readdirSync(join(REPO, dir))
      .filter((file) => file.endsWith('.json'))
      .map((file): [string, ArtifactIR] => {
        const parsed = JSON.parse(readFileSync(join(REPO, dir, file), 'utf8')) as {
          ir?: ArtifactIR
        }
        return [`${dir}/${file}`, parsed.ir ?? (parsed as ArtifactIR)]
      })
      .filter(([, ir]) => typeof ir.entryNodeId === 'string' && ir.nodes.every((n) => n.data)),
  )
}

/** The newest version of every node in the repository's registry. */
function registryDefinitions(): NodeDefinition[] {
  const root = join(REPO, 'registry/nodes')
  return readdirSync(root).flatMap((id) => {
    const versions = readdirSync(join(root, id))
      .filter((name) => /^\d+\.\d+\.\d+$/.test(name))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    const file = join(root, id, versions.at(-1) ?? '', 'node.json')
    return existsSync(file) ? [JSON.parse(readFileSync(file, 'utf8')) as NodeDefinition] : []
  })
}

const definitions = [...bundledNodeDefinitions, ...registryDefinitions()]
const ajv = new Ajv({ strict: false, allErrors: true })

const slack = {
  id: 'slack',
  name: 'Slack',
  version: '1.0.0',
  configSchema: {
    main: {
      label: 'Main',
      fields: {
        token: {
          type: 'secret',
          label: 'Bot token',
          required: true,
          envVarName: 'SLACK_BOT_TOKEN',
        },
        action: {
          type: 'select',
          label: 'Action',
          required: true,
          options: ['Send Message', 'Get User'],
        },
        channel: {
          type: 'string',
          label: 'Channel',
          required: true,
          showWhen: { field: 'action', in: ['Send Message'] },
        },
        limit: { type: 'number', label: 'Limit', validation: { min: 1, max: 100 } },
        mode: {
          type: 'select',
          label: 'Mode',
          required: true,
          default: 'fast',
          options: ['fast', 'safe'],
        },
      },
    },
  },
} as unknown as NodeDefinition

describe('the schema an editor checks a node’s inputs with', () => {
  const check = ajv.compile(nodeInputsSchema(slack))

  it.each([
    ['a value the definition offers', { action: 'Get User' }, true],
    ['a misspelt option', { action: 'Send Mesage' }, false],
    [
      'an expression in place of an option or a number',
      { action: '{{pick.action}}', limit: '{{n}}' },
      true,
    ],
    [
      'an option left empty and a number left out as null',
      { action: 'Get User', mode: '', limit: null },
      true,
    ],
    ['an option set to null', { action: 'Get User', mode: null }, true],
    ['a number outside its limits', { action: 'Get User', limit: 500 }, false],
    ['a missing required input', {}, false],
    ['a field that is required only for the chosen action', { action: 'Send Message' }, false],
    ['that field given', { action: 'Send Message', channel: '#ops' }, true],
    ['a key the definition doesn’t name', { action: 'Get User', retries: 3 }, true],
  ])('%s', (_name, inputs, valid) => {
    expect(check(inputs)).toBe(valid)
  })

  it('never holds or demands a secret, and never demands what has a default', () => {
    const schema = nodeInputsSchema(slack) as { properties: object; required: string[] }
    expect(Object.keys(schema.properties)).not.toContain('token')
    expect(schema.required).toEqual(['action'])
  })
})

describe('the schema of a workflow file', () => {
  const schema = workflowFileSchema(definitions)

  it('is a valid schema that knows every built-in and registry node', () => {
    expect(ajv.validateSchema(schema)).toBe(true)
    expect(definitions.length).toBeGreaterThan(60)
  })

  // The guard that matters: it must never flag what the instance accepts.
  it.each(documents())('accepts %s as it is written to disk', (_file, ir) => {
    const check = ajv.compile(schema)
    const graph = JSON.parse(JSON.stringify(toLocalFiles(ir).graph)) as unknown
    check(graph)
    expect(check.errors ?? []).toEqual([])
  })

  it('checks a node by its kind, and leaves a kind it doesn’t know alone', () => {
    const check = ajv.compile(workflowFileSchema([slack]))
    const file = (type: string, inputs: object) => ({
      name: 'A',
      entry: 'a',
      edges: [],
      nodes: [{ id: 'a', type, name: 'A', inputs }],
    })
    expect(check(file('slack', { action: 'Send Mesage' }))).toBe(false)
    expect(check(file('not-installed', { action: 'Send Mesage' }))).toBe(true)
  })
})
