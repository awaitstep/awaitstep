import { describe, expect, it } from 'vitest'
import {
  legacyNodeBundleChecksumInput,
  nodeBundleChecksumInput,
  authoredNodeDefinitionSchema,
  nodeBundleSchema,
  nodeDefinitionSchema,
  stableStringify,
} from '../node-bundle.js'

const definition = {
  id: 'example',
  name: 'Example',
  version: '1.0.0',
  description: 'Example node',
  category: 'Utilities',
  author: 'awaitstep',
  license: 'Apache-2.0',
  configSchema: {},
  outputSchema: {},
  providers: ['acme'],
}

const bundle = {
  definition,
  templates: { acme: 'export default async function (ctx) {}' },
  bundledAt: new Date().toISOString(),
  checksum: `sha256:${'a'.repeat(64)}`,
}

describe('nodeBundleSchema', () => {
  it('accepts provider ids registered outside the shared package', () => {
    expect(nodeBundleSchema.safeParse(bundle).success).toBe(true)
  })

  it('rejects an empty provider id', () => {
    const result = nodeBundleSchema.safeParse({
      ...bundle,
      definition: { ...definition, providers: [''] },
    })
    expect(result.success).toBe(false)
  })

  it('rejects a provider id that could escape the template path', () => {
    const result = nodeBundleSchema.safeParse({
      ...bundle,
      definition: { ...definition, providers: ['../../secret'] },
      templates: { '../../secret': 'export default async function (ctx) {}' },
    })
    expect(result.success).toBe(false)
  })
})

describe('nodeDefinitionSchema', () => {
  // Before, only Library nodes were checked: a marketplace node's own `export`
  // field would have been read as "Return this value" and never reach its template.
  it('refuses a config field named like a placement setting, for every node', () => {
    for (const name of ['inline', 'export', 'exportAs']) {
      const result = nodeDefinitionSchema.safeParse({
        ...definition,
        configSchema: {
          settings: { label: 'Settings', fields: { [name]: { type: 'boolean', label: name } } },
        },
      })
      expect(result.success).toBe(false)
      expect(result.error?.issues[0]).toMatchObject({
        path: ['configSchema', 'settings', 'fields', name],
        message: `"${name}" is reserved for how the node runs; rename the field`,
      })
    }
  })

  it.each([
    ['sql', true],
    ['json', true],
    ['cobol', false],
  ])('takes a text field written in a language it knows: %s', (language, taken) => {
    const result = nodeDefinitionSchema.safeParse({
      ...definition,
      configSchema: {
        settings: {
          label: 'Settings',
          fields: { query: { type: 'textarea', label: 'SQL', language } },
        },
      },
    })
    expect(result.success).toBe(taken)
  })

  it.each([
    ['database-connection', true],
    ['x'.repeat(65), false],
    [7, false],
  ])('takes a field that names the control to draw it with: %s', (control, taken) => {
    const result = nodeDefinitionSchema.safeParse({
      ...definition,
      configSchema: {
        settings: {
          label: 'Settings',
          fields: { connection: { type: 'string', label: 'Connection', control } },
        },
      },
    })
    expect(result.success).toBe(taken)
  })

  it('refuses one field name on two tabs', () => {
    const result = nodeDefinitionSchema.safeParse({
      ...definition,
      configSchema: {
        first: { label: 'First', fields: { id: { type: 'string', label: 'ID' } } },
        second: { label: 'Second', fields: { id: { type: 'string', label: 'ID again' } } },
      },
    })
    expect(result.success).toBe(false)
    expect(result.error?.issues).toContainEqual(
      expect.objectContaining({
        path: ['configSchema', 'second', 'fields', 'id'],
        message: '"id" is already a field on tab "first"; field names must be unique across tabs',
      }),
    )
  })

  // `toString` read the field map's inherited method as a field.
  it.each(['missing', 'toString'])(
    'refuses a showWhen naming a field the node does not have: %s',
    (name) => {
      const result = nodeDefinitionSchema.safeParse({
        ...definition,
        configSchema: {
          settings: {
            label: 'Settings',
            fields: {
              action: { type: 'select', label: 'Action', options: ['A'] },
              other: { type: 'string', label: 'Other', showWhen: { field: name, in: ['A'] } },
            },
          },
        },
      })
      expect(result.success).toBe(false)
      expect(result.error?.issues).toContainEqual(
        expect.objectContaining({
          path: ['configSchema', 'settings', 'fields', 'other', 'showWhen', 'field'],
          message: `names "${name}", which is not a field on this node`,
        }),
      )
    },
  )

  // A record parse drops `__proto__` silently, so the field would vanish on publish.
  it.each([
    [
      '{"settings":{"label":"S","fields":{"__proto__":{"type":"string","label":"X"}}}}',
      ['settings', 'fields', '__proto__'],
    ],
    [
      '{"settings":{"label":"S","fields":{"constructor":{"type":"string","label":"X"}}}}',
      ['settings', 'fields', 'constructor'],
    ],
    ['{"__proto__":{"label":"S","fields":{"x":{"type":"string","label":"X"}}}}', ['__proto__']],
    ['{"__proto__":{"type":"string","label":"X"}}', ['__proto__']],
  ])('refuses an unsafe tab or field name: %s', (configSchema, path) => {
    const result = nodeDefinitionSchema.safeParse({
      ...definition,
      configSchema: JSON.parse(configSchema),
    })
    expect(result.success).toBe(false)
    expect(result.error?.issues).toContainEqual(
      expect.objectContaining({ path: ['configSchema', ...path] }),
    )
  })

  it('refuses a showWhen value the field it watches does not offer', () => {
    const result = nodeDefinitionSchema.safeParse({
      ...definition,
      configSchema: {
        settings: {
          label: 'Settings',
          fields: {
            action: { type: 'select', label: 'Action', options: ['A', 'B'] },
            other: { type: 'string', label: 'Other', showWhen: { field: 'action', in: ['C'] } },
          },
        },
      },
    })
    expect(result.success).toBe(false)
    expect(result.error?.issues).toContainEqual(
      expect.objectContaining({
        path: ['configSchema', 'settings', 'fields', 'other', 'showWhen', 'in', 0],
        message: '"C" is not an option of "action"',
      }),
    )
  })

  it('parses a flat pre-tabs configSchema as one tab, so a stored node still loads', () => {
    const result = nodeDefinitionSchema.safeParse({
      ...definition,
      configSchema: { city: { type: 'string', label: 'City' } },
    })
    expect(result.success).toBe(true)
    expect(result.data?.configSchema).toEqual({
      config: { label: 'Settings', fields: { city: { type: 'string', label: 'City' } } },
    })
  })

  it('ignores keys inside a field or tab that a newer definition carries', () => {
    const result = nodeDefinitionSchema.safeParse({
      ...definition,
      configSchema: {
        settings: {
          label: 'Settings',
          summary: 'a newer tab hint',
          fields: {
            value: {
              type: 'string',
              label: 'Value',
              hint: 'a newer field hint',
              showWhen: { field: 'value', in: ['x'], note: 'a newer condition hint' },
            },
          },
        },
      },
    })
    expect(result.success).toBe(true)
    // The definition itself stays strict: a misspelt top-level key is refused.
    expect(nodeDefinitionSchema.safeParse({ ...definition, future: true }).success).toBe(false)
  })

  // Visibility runs for every node on each save, check and deploy; an
  // unbounded list let one published node stall the server.
  it.each([
    [
      'too many tabs',
      Object.fromEntries(
        Array.from({ length: 13 }, (_, i) => [
          `t${i}`,
          { label: 'T', fields: { [`f${i}`]: { type: 'string', label: 'F' } } },
        ]),
      ),
      'a node has at most 12 tabs; this one has 13',
    ],
    [
      'too many fields',
      {
        s: {
          label: 'S',
          fields: Object.fromEntries(
            Array.from({ length: 101 }, (_, i) => [`f${i}`, { type: 'string', label: 'F' }]),
          ),
        },
      },
      'a node has at most 100 fields; this one has 101',
    ],
    [
      'too many options',
      {
        s: {
          label: 'S',
          fields: {
            a: {
              type: 'select',
              label: 'A',
              options: Array.from({ length: 101 }, (_, i) => `o${i}`),
            },
          },
        },
      },
      'a select offers at most 100 options',
    ],
    [
      'too many showWhen values',
      {
        s: {
          label: 'S',
          fields: {
            a: { type: 'string', label: 'A' },
            b: { type: 'string', label: 'B', showWhen: { field: 'a', in: Array(101).fill('x') } },
          },
        },
      },
      'a showWhen lists at most 100 values',
    ],
    [
      'a showWhen value that is not a plain value',
      {
        s: {
          label: 'S',
          fields: {
            a: { type: 'string', label: 'A' },
            b: { type: 'string', label: 'B', showWhen: { field: 'a', in: [['x']] } },
          },
        },
      },
      undefined,
    ],
  ])('refuses a node with %s', (_case, configSchema, message) => {
    const result = nodeDefinitionSchema.safeParse({ ...definition, configSchema })
    expect(result.success).toBe(false)
    if (message) {
      expect(result.error?.issues).toContainEqual(expect.objectContaining({ message }))
    }
  })

  // A read drops these keys, so an author's typo used to vanish without a word.
  it.each([
    [
      { s: { label: 'S', summary: 'x', fields: { a: { type: 'string', label: 'A' } } } },
      ['s', 'summary'],
    ],
    [
      { s: { label: 'S', fields: { a: { type: 'string', label: 'A', requird: true } } } },
      ['s', 'fields', 'a', 'requird'],
    ],
    [
      { s: { label: 'S', fields: { a: { type: 'string', label: 'A', validation: { minn: 1 } } } } },
      ['s', 'fields', 'a', 'validation', 'minn'],
    ],
    [
      {
        s: {
          label: 'S',
          fields: {
            a: { type: 'select', label: 'A', options: ['x'] },
            b: { type: 'string', label: 'B', showWhen: { field: 'a', in: ['x'], whn: 1 } },
          },
        },
      },
      ['s', 'fields', 'b', 'showWhen', 'whn'],
    ],
    [{ a: { type: 'string', label: 'A', showwhen: { field: 'a', in: [] } } }, ['a', 'showwhen']],
  ])('refuses a key a node author misspelt inside a tab or field: %j', (configSchema, path) => {
    expect(nodeDefinitionSchema.safeParse({ ...definition, configSchema }).success).toBe(true)
    const result = authoredNodeDefinitionSchema.safeParse({ ...definition, configSchema })
    expect(result.success).toBe(false)
    expect(result.error?.issues).toContainEqual(
      expect.objectContaining({
        path: ['configSchema', ...path],
        message: `unknown key "${path[path.length - 1]}"`,
      }),
    )
  })

  it('refuses a tab named after one these rules add, and a tab with no fields', () => {
    const reserved = nodeDefinitionSchema.safeParse({
      ...definition,
      configSchema: { retries: { label: 'Retries', fields: {} } },
    })
    expect(reserved.success).toBe(false)
    expect(reserved.error?.issues).toContainEqual(
      expect.objectContaining({
        path: ['configSchema', 'retries'],
        message: '"retries" is reserved for a tab these rules add; rename the tab',
      }),
    )
    const empty = nodeDefinitionSchema.safeParse({
      ...definition,
      configSchema: {
        settings: { label: 'Settings', fields: {} },
        more: { label: 'More', fields: { a: { type: 'string', label: 'A' } } },
      },
    })
    expect(empty.success).toBe(false)
    expect(empty.error?.issues).toContainEqual(
      expect.objectContaining({
        path: ['configSchema', 'settings'],
        message: 'a tab must hold at least one field',
      }),
    )
  })
})

describe('stableStringify', () => {
  it('is independent of object key order at every depth', () => {
    const left = { b: 2, a: { d: 4, c: 3 }, list: [{ z: 1, y: 2 }] }
    const right = { list: [{ y: 2, z: 1 }], a: { c: 3, d: 4 }, b: 2 }
    expect(stableStringify(left)).toBe(stableStringify(right))
  })

  it('keeps array order', () => {
    expect(stableStringify({ list: [1, 2] })).not.toBe(stableStringify({ list: [2, 1] }))
  })
})

describe('nodeBundleChecksumInput', () => {
  it('is stable when definition keys are reordered', () => {
    const left = { definition: { b: 2, a: 1 }, templates: { cloudflare: 'x' } }
    const right = { templates: { cloudflare: 'x' }, definition: { a: 1, b: 2 } }
    expect(nodeBundleChecksumInput(left.definition as never, left.templates)).toBe(
      nodeBundleChecksumInput(right.definition as never, right.templates),
    )
  })
})

describe('legacyNodeBundleChecksumInput', () => {
  it('keeps the definition’s own key order, as releases before the stable checksum hash it', () => {
    const templates = { cloudflare: 'x' }
    expect(legacyNodeBundleChecksumInput({ b: 2, a: 1 }, templates)).toBe(
      '{"definition":{"b":2,"a":1},"templates":{"cloudflare":"x"}}',
    )
    expect(legacyNodeBundleChecksumInput({ b: 2, a: 1 }, templates)).not.toBe(
      legacyNodeBundleChecksumInput({ a: 1, b: 2 }, templates),
    )
  })
})
