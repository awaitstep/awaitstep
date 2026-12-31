import { describe, expect, it } from 'vitest'
import { ASSISTANT_INSTRUCTION_PARTS, assistantInstructions } from '../assistant/instructions.js'

describe('assistantInstructions', () => {
  it('lets an edition that deploys without an account replace what is said about one', () => {
    const own = assistantInstructions({
      deployTarget: 'A deploy needs no account.',
      dashboardOnly: 'Deleting Library items is the person’s.',
      edition: ['There are no bindings.'],
    })
    expect(own).toContain('A deploy needs no account.')
    expect(own).not.toMatch(/connect their Cloudflare account|connecting accounts/)
    expect(own).toContain('There are no bindings.')
    // The rest stays: only the lines named are replaced.
    expect(own).toContain(ASSISTANT_INSTRUCTION_PARTS.madeFunction)
  })
})
