import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { validateIR, validateScript, type WorkflowIR } from '@awaitstep/ir'
import { generatedCodeProblems } from '../generated-code-problems.js'

// The agent skills ship these as documents to copy: each must pass every save check.
const SKILLS = join(import.meta.dirname, '../../../../skills')
const examples = readdirSync(SKILLS).flatMap((skill) => {
  const dir = join(SKILLS, skill, 'references/examples')
  let files: string[]
  try {
    files = readdirSync(dir).filter((file) => file.endsWith('.json') && !file.endsWith('.n8n.json'))
  } catch {
    return []
  }
  return files.map((file) => [`${skill}/${file}`, join(dir, file)] as const)
})

describe('the skills’ example workflows', () => {
  it('are found', () => {
    expect(examples.length).toBeGreaterThan(5)
  })

  it.each(examples)('%s passes every save check', (_, path) => {
    const ir = JSON.parse(readFileSync(path, 'utf8')) as WorkflowIR
    const validate = (ir as { kind?: string }).kind === 'script' ? validateScript : validateIR
    expect(validate(ir)).toMatchObject({ ok: true })
    expect(generatedCodeProblems(ir)).toEqual([])
  })
})
