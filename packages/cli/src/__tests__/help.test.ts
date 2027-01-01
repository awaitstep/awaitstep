import { describe, expect, it } from 'vitest'
import { readCommandLine } from '../command-line.js'
import { COMMANDS, commandHelp, nearest, overview } from '../help.js'

describe('help', () => {
  it('describes every command under a usage the command line reads as that command', () => {
    for (const one of COMMANDS) {
      const typed = one.usage.split(' ').filter((word) => /^[a-z]+$/.test(word))
      expect(readCommandLine([...typed.slice(0, 2), '--help']), one.usage).toMatchObject({
        topic: one.command,
      })
      expect(overview()).toContain(one.usage)
      expect(commandHelp(one.command)).toContain(`Usage: awaitstep ${one.usage}`)
    }
  })

  it('suggests a close command and stays quiet about a far one', () => {
    expect(nearest('pul', ['pull', 'push', 'status'])).toBe('pull')
    expect(nearest('stauts', ['pull', 'push', 'status'])).toBe('status')
    expect(nearest('deploy', ['pull', 'push', 'status'])).toBeNull()
  })
})
