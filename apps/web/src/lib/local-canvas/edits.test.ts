import { describe, expect, it } from 'vitest'
import type { ArtifactIR, WorkflowNode } from '@awaitstep/ir'
import {
  afterEditSave,
  clashing,
  edited,
  inputsOf,
  stepped,
  unsavedEdits,
  valueOf,
  withEdits,
} from './edits'

const step = {
  id: 'charge',
  type: 'step',
  name: 'Charge',
  data: { code: 'return 1', note: 'a' },
} as unknown as WorkflowNode
const http = {
  id: 'fetch',
  type: 'http_request',
  name: 'Fetch',
  data: { method: 'GET', code: 'kept: not a step’s file' },
} as unknown as WorkflowNode
const document = { nodes: [step, http], edges: [] } as unknown as ArtifactIR

describe('edits the local canvas holds until Save', () => {
  it('never sends a step’s code as an input, and keeps another node’s own “code” field', () => {
    expect(inputsOf(step)).toEqual({ note: 'a' })
    expect(inputsOf(http)).toEqual(http.data)
  })

  it('shows an edit on the document without touching the other nodes', () => {
    const edits = edited({}, http, (now) => ({ ...now, data: { ...now.data, method: 'POST' } }))
    const shown = withEdits(document, edits)
    expect(shown.nodes[1]!.data.method).toBe('POST')
    expect(shown.nodes[0]).toBe(step)
  })

  it('has nothing to save for an edit typed back to what the file says, or for a node that is gone', () => {
    const back = edited({}, http, (now) => ({ ...now, name: 'Fetch' }))
    expect(unsavedEdits(back, document.nodes)).toEqual([])
    const renamed = edited({}, http, (now) => ({ ...now, name: 'Get it' }))
    expect(unsavedEdits(renamed, document.nodes)).toHaveLength(1)
    expect(unsavedEdits(renamed, [step])).toEqual([])
  })

  it('sees a clash when the file changed after the edit began, and none when only the page did', () => {
    const mine = edited({}, http, (now) => ({ ...now, name: 'Mine' }))
    expect(clashing(mine, document.nodes)).toEqual([])
    const onDisk = { ...http, name: 'Renamed in the editor' } as WorkflowNode
    expect(clashing(mine, [step, onDisk])).toEqual([onDisk])
    // What Save says it started from is the file as it was, never the file as it is now.
    expect(unsavedEdits(mine, [step, onDisk])[0]!.edit.base.name).toBe('Fetch')
  })

  it('keeps an edit that failed to save, or that changed again while it was being saved', () => {
    const first = edited({}, http, (now) => ({ ...now, name: 'One' }))
    const sent = unsavedEdits(first, document.nodes)
    expect(afterEditSave(first, sent, ['fetch'])).toEqual({})
    expect(afterEditSave(first, sent, [])).toEqual(first)
    const again = edited(first, http, (now) => ({ ...now, name: 'Two' }))
    expect(afterEditSave(again, sent, ['fetch']).fetch!.name).toBe('Two')
  })

  it('never takes its own save for a change in the files when typing went on during the save', () => {
    const first = edited({}, http, (now) => ({ ...now, name: 'One' }))
    const sent = unsavedEdits(first, document.nodes)
    const again = edited(first, http, (now) => ({ ...now, name: 'Two' }))
    const kept = afterEditSave(again, sent, ['fetch'])
    const onDisk = { ...http, name: 'One' } as WorkflowNode
    expect(clashing(kept, [step, onDisk])).toEqual([])
    expect(unsavedEdits(kept, [step, onDisk])[0]!.edit.base.name).toBe('One')
  })

  it('undoes a saved edit as a new edit on the file as it is now, and holds nothing when undone to the file', () => {
    const before = valueOf({}, http)
    const saved = { ...http, name: 'Saved' } as WorkflowNode
    const undone = stepped({}, saved, before)
    expect(unsavedEdits(undone, [step, saved])[0]!.edit.name).toBe('Fetch')
    expect(clashing(undone, [step, saved])).toEqual([])
    expect(stepped(undone, saved, valueOf({}, saved))).toEqual({})
  })
})
