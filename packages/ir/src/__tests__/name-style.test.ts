import { describe, expect, it } from 'vitest'
import { buildVarNameMap, withNameStyle } from '../var-names.js'

const named = (names: string[], nameStyle?: 'lowercase' | 'typed') => [
  ...buildVarNameMap({
    nodes: names.map((name, i) => ({ id: `n${i}`, name, type: 'step' })) as never,
    ...(nameStyle && { nameStyle }),
  }).values(),
]

describe('how code writes the names of steps', () => {
  it('is lowercase in a new workflow, and as typed in one from before, whose code would break', () => {
    const names = ['Get Slack messages', 'fetchOrder', 'Get slack messages']
    expect(named(names, 'lowercase')).toEqual([
      'get_slack_messages',
      'fetchOrder',
      'get_slack_messages_2',
    ])
    for (const before of [named(names), named(names, 'typed')]) {
      expect(before).toEqual(['Get_Slack_messages', 'fetchOrder', 'Get_slack_messages'])
    }
  })

  it('never makes a word the language or the runtime uses', () => {
    for (const name of ['Delete', 'Await', 'Fetch', 'Env']) {
      expect(named([name], 'lowercase')[0]).not.toBe(name.toLowerCase())
    }
  })

  it.each([
    ['a first version that asks for nothing', {}, null, 'lowercase'],
    ['a first version that asks to keep them', { nameStyle: 'typed' }, null, undefined],
    ['one from before', {}, {}, undefined],
    ['one that is lowercase', {}, { nameStyle: 'lowercase' }, 'lowercase'],
    ['one from before that asks for it', { nameStyle: 'lowercase' }, {}, 'lowercase'],
  ] as const)('is settled at a save, for %s', (_label, ir, before, stored) => {
    expect(withNameStyle({ ...ir }, before).nameStyle).toBe(stored)
  })
})
