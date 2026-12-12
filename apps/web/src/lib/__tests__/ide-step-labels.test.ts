import { describe, expect, it } from 'vitest'
import { stepFileLabels } from '../ide/step-labels'

type Step = { path: string; name: string }

// Quick open maps a shown path back to its file, so a label that repeats
// another file's name would open (and let someone edit) the wrong step.
describe('stepFileLabels', () => {
  it.each<[string, Step[], string[], string[]]>([
    [
      'steps that format alike',
      [
        { path: 'steps/a1.ts', name: 'Charge card' },
        { path: 'steps/b2.ts', name: 'charge card' },
      ],
      [],
      ['charge_card.ts', 'charge_card_2.ts'],
    ],
    [
      "another step's real file name",
      [
        { path: 'steps/charge_card.ts', name: 'Refund' },
        { path: 'steps/b2.ts', name: 'Charge card' },
      ],
      [],
      ['refund.ts', 'charge_card_2.ts'],
    ],
    [
      'a file stored in the folder',
      [{ path: 'steps/a1.ts', name: 'Charge card' }],
      ['Charge_Card.ts'],
      ['charge_card_2.ts'],
    ],
    [
      'names that differ only in case',
      [
        { path: 'steps/a1.ts', name: 'SendEmail' },
        { path: 'steps/b2.ts', name: 'sendemail' },
      ],
      [],
      ['sendemail.ts', 'sendemail_2.ts'],
    ],
    [
      "a step's own real file name",
      [
        { path: 'steps/b2.ts', name: 'Charge card' },
        { path: 'steps/charge_card.ts', name: 'Charge card' },
      ],
      [],
      ['charge_card_2.ts', 'charge_card.ts'],
    ],
  ])('never shows a step under a name another file has: %s', (_, steps, reserved, expected) => {
    const { labels } = stepFileLabels(steps, reserved)
    expect(steps.map((step) => labels.get(step.path))).toEqual(expected)
  })
})
