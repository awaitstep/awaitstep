import { z } from 'zod'
import { SKILLS, type PackSkill } from '../skills/pack.gen.js'
import { editionNote, FILE_NOTE, OVER_THIS_CONNECTION } from '../skills/instructions.js'
import { defineTool, jsonResult, textResult } from './tool.js'

const SKILL_NAMES = SKILLS.map((skill) => skill.name) as [string, ...string[]]
const ENTRY_FILE = 'SKILL.md'

function skillNamed(name: string): PackSkill {
  // The input is an enum of these names: a miss is a broken pack, not input.
  const skill = SKILLS.find((s) => s.name === name)
  if (!skill) throw new Error(`No skill named ${name}`)
  return skill
}

/** A skill's entry page, and at its end the files read_skill_file reads. */
export function skillPage(name: string): string {
  const skill = skillNamed(name)
  const others = Object.keys(skill.files).filter((path) => path !== ENTRY_FILE)
  const index = others.length
    ? `\n\n---\nFiles in ${skill.name} (read_skill_file):\n${others.map((p) => `- ${p}`).join('\n')}\n`
    : ''
  return `${skill.files[ENTRY_FILE] ?? ''}${index}`
}

export const listSkills = defineTool({
  name: 'list_skills',
  description:
    'The AwaitStep skills, by name and what each is for: building workflows or Functions, converting from n8n, bindings, custom nodes and more. Read the one that matches the request with read_skill before building or changing anything.',
  input: {},
  effect: 'read',
  async run() {
    return jsonResult(SKILLS.map(({ name, description }) => ({ name, description })))
  },
})

export const readSkill = defineTool({
  name: 'read_skill',
  description:
    'Read a skill (names from list_skills): how to do one kind of AwaitStep work. Read the matching skill before building or changing anything. It starts with how its REST calls map to tools here, and ends with its other files for read_skill_file.',
  input: { name: z.enum(SKILL_NAMES).describe('A skill name from the list') },
  effect: 'read',
  async run(args, { edition }) {
    return textResult(
      `${OVER_THIS_CONNECTION}${editionNote(edition)}\n\n---\n\n${skillPage(args.name)}`,
    )
  },
})

export const readSkillFile = defineTool({
  name: 'read_skill_file',
  description:
    'Read one file of a skill: a reference page or an example, by the path read_skill lists (for example references/ir.md).',
  input: {
    name: z.enum(SKILL_NAMES).describe('A skill name from the list'),
    path: z.string().min(1).max(256).describe('A path from the end of read_skill'),
  },
  effect: 'read',
  async run(args) {
    const skill = skillNamed(args.name)
    // Looked up in the bundled pack, never on disk: a path names a file or nothing.
    const text = Object.hasOwn(skill.files, args.path) ? skill.files[args.path] : undefined
    if (text === undefined) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `No file ${args.path} in ${skill.name}. Its files: ${Object.keys(skill.files).join(', ')}`,
          },
        ],
      }
    }
    return textResult(`${FILE_NOTE}\n\n${text}`)
  },
})
