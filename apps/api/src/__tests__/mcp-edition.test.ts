import { describe, expect, it } from 'vitest'
import { OVER_THIS_CONNECTION, serverInstructions } from '../mcp/skills/instructions.js'
import { SERVER_INSTRUCTIONS } from '../mcp/server.js'
import { readSkill } from '../mcp/tools/skills.js'
import type { ToolContext } from '../mcp/tools/tool.js'

const skill = async (edition?: string[]) => {
  const answer = await readSkill.run({ name: 'awaitstep' }, { edition } as unknown as ToolContext)
  return (answer.content[0] as { text: string }).text
}

describe('an edition’s own lines for agent apps', () => {
  it('are told on connecting and at the top of a skill', async () => {
    const edition = ['Deploys need no account.']
    expect(serverInstructions(edition)).toContain('Deploys need no account.')
    const page = await skill(edition)
    expect(page.indexOf('Deploys need no account.')).toBeLessThan(page.indexOf('\n---\n'))
  })

  it('leave everything as it was when there are none', async () => {
    expect(serverInstructions([])).toBe(SERVER_INSTRUCTIONS)
    expect((await skill()).startsWith(`${OVER_THIS_CONNECTION}\n\n---\n\n`)).toBe(true)
  })
})
