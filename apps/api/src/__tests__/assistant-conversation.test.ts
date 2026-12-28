import { describe, expect, it } from 'vitest'
import type { AssistantRoundRow, AssistantTurnRow } from '@awaitstep/db'
import { modelMessages, type RoundContent } from '../assistant/conversation.js'

const turn = (id: string, status: AssistantTurnRow['status'] = 'done'): AssistantTurnRow => ({
  id,
  text: `message ${id}`,
  status,
  reason: null,
  place: JSON.stringify({ project: { id: 'p', name: 'P' }, since: [], note: null }),
  heardAt: '',
  createdAt: '',
})
const round = (turnId: string, seq: number, content: RoundContent, native?: object) =>
  ({
    turnId,
    seq,
    content: JSON.stringify(content),
    nativeFor: native ? 'here' : 'elsewhere',
    native: JSON.stringify(native ?? {}),
  }) satisfies AssistantRoundRow
const called = (id: string, text: string): RoundContent => ({
  parts: [{ type: 'call', id, name: 'list', input: {} }],
  answers: [{ id, name: 'list', text, isError: false }],
})

describe('a conversation sent again', () => {
  it('to another provider, has ids each of them takes, and answers keep to their calls', () => {
    const stored = [
      round('t1', 0, called('toolu_01AbCdEf-long_id', 'a')),
      round('t1', 1, called('functions.list:0', 'b')),
    ]
    const ids = modelMessages([turn('t1')], stored, 'here').flatMap((m) =>
      m.role === 'tools'
        ? m.answers.map((a) => a.id)
        : m.role === 'assistant'
          ? m.parts.flatMap((p) => (p.type === 'call' ? [p.id] : []))
          : [],
    )
    expect(ids).toHaveLength(4)
    expect(ids[0]).toBe(ids[1])
    expect(ids[2]).toBe(ids[3])
    expect(ids[0]).not.toBe(ids[2])
    for (const id of ids) expect(id).toMatch(/^[a-zA-Z0-9]{9}$/)
  })

  it('has no blank text, which a provider refuses for good', () => {
    const stored = [round('t1', 0, { parts: [{ type: 'text', text: ' \n' }] })]
    expect(modelMessages([turn('t1', 'failed')], stored, 'here')[1]).toEqual({
      role: 'assistant',
      parts: [{ type: 'text', text: '(This answer was cut off here.)' }],
    })
  })

  it('says where work was left out, and sends no thought from after it', () => {
    const left = { ...round('t1', 0, called('c1', 'long'), {}), content: null, native: null }
    const rounds = [
      left,
      round('t1', 1, { parts: [{ type: 'text', text: 'Built' }] }, {}),
      round('t2', 0, { parts: [{ type: 'text', text: 'Yes' }] }, {}),
    ]
    const messages = modelMessages([turn('t1'), turn('t2')], rounds, 'here')
    expect(messages).toMatchObject([
      { role: 'user', text: expect.stringContaining('left out here') },
      { role: 'assistant', parts: [{ text: 'Built' }], edited: true },
      { role: 'user', text: expect.not.stringContaining('left out here') },
      { role: 'assistant', parts: [{ text: 'Yes' }], edited: true },
    ])
  })
})
