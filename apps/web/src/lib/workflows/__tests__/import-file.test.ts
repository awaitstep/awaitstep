import { describe, expect, it } from 'vitest'
import exported from './fixtures/exported-workflow.json'
import { exportedDocument, NOT_JSON, parseImportFile, wrongKindMessage } from '../import-file'

const content = JSON.stringify(exported)

describe('parseImportFile', () => {
  it('reads a workflow export: its graph, kind, name and description', () => {
    const file = parseImportFile(content, 'simple.ir.json', 'workflow')
    expect(file.kind).toBe('workflow')
    expect(file.name).toBe('simple-workflow')
    expect(file.description).toBe('A simple two-step workflow')
    expect(file.ir.nodes.map((n) => n.id)).toEqual(exported.nodes.map((n) => n.id))
  })

  it('keeps a function a function', () => {
    const script = {
      ...exported,
      kind: 'script',
      nodes: exported.nodes.filter((n) => n.id === 'step-1'),
      edges: [],
    }
    expect(parseImportFile(JSON.stringify(script), 'fn.json', 'script').kind).toBe('script')
  })

  it('reads an older function export with no trigger, as the API would', () => {
    const legacy = {
      ...exported,
      kind: 'script',
      nodes: exported.nodes.filter((n) => n.id === 'step-1'),
      edges: [],
    }
    expect(parseImportFile(JSON.stringify(legacy), 'old-fn.json', 'script').kind).toBe('script')
  })

  it('names it after the file when the export has no name', () => {
    const unnamed = { ...exported, metadata: { ...exported.metadata, name: '  ' } }
    expect(
      parseImportFile(JSON.stringify(unnamed), 'lead-enrichment.ir.json', 'workflow').name,
    ).toBe('lead-enrichment')
  })

  it.each([
    { found: 'script', expected: 'workflow' },
    { found: 'workflow', expected: 'script' },
  ] as const)('refuses a $found file imported as a $expected', ({ found, expected }) => {
    const file =
      found === 'script'
        ? {
            ...exported,
            kind: 'script',
            nodes: exported.nodes.filter((n) => n.id === 'step-1'),
            edges: [],
          }
        : exported
    expect(() => parseImportFile(JSON.stringify(file), 'x.json', expected)).toThrow(
      wrongKindMessage(found, expected),
    )
  })

  it('refuses a file that isn’t JSON', () => {
    expect(() => parseImportFile('{ nope', 'x.json', 'workflow')).toThrow(NOT_JSON)
  })

  it('refuses JSON that isn’t an export, saying what is wrong', () => {
    expect(() => parseImportFile(JSON.stringify({ nodes: 'no' }), 'x.json', 'workflow')).toThrow(
      /^That file isn’t a workflow or function export: /,
    )
  })
})

describe('exportedDocument', () => {
  const fn = { ...exported, nodes: exported.nodes.filter((n) => n.id === 'step-1'), edges: [] }

  it('writes a function’s kind into a document saved without one, so it imports as a function', () => {
    const file = exportedDocument(JSON.stringify(fn), 'script')
    expect(parseImportFile(file, 'fn.json', 'script').kind).toBe('script')
  })

  it('writes down how the code writes names, so an import never renames it', () => {
    const styleOf = (doc: object) => {
      const file = exportedDocument(JSON.stringify(doc), 'workflow')
      return parseImportFile(file, 'x.json', 'workflow').ir.nameStyle
    }
    expect(styleOf(exported)).toBe('typed')
    expect(styleOf({ ...exported, nameStyle: 'lowercase' })).toBe('lowercase')
    // A file from before the field was written with names as typed.
    expect(parseImportFile(JSON.stringify(exported), 'x.json', 'workflow').ir.nameStyle).toBe(
      'typed',
    )
  })
})
