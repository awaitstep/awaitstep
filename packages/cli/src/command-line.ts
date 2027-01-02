import { nearest } from './help.js'

/** What a typed command line asks for, whichever of its spellings was used. */
export type CommandName =
  | 'help'
  | 'version'
  | 'init'
  | 'login'
  | 'logout'
  | 'project-ls'
  | 'project-use'
  | 'workflow-new'
  | 'workflow-status'
  | 'workflow-check'
  | 'workflow-lowercase'
  | 'workflow-dev'
  | 'workflow-types'
  | 'workflow-fetch'
  | 'workflow-pull'
  | 'workflow-push'
  | 'node-add'
  | 'node-install'
  | 'node-ls'
  | 'node-rm'

export interface CommandLine {
  command: CommandName
  /** What follows the command: project names for `project use`, a folder for `workflow push`, node ids. */
  args: string[]
  force: boolean
  all: boolean
  /** `workflow new --function`: start a Function, not a workflow. */
  function: boolean
  /** For help: the command or group asked about; absent for the first screen. */
  topic?: Exclude<CommandName, 'help' | 'version'> | 'project' | 'workflow' | 'node'
}

/** A line that can't be run: why, and the command to read about when it named one. */
export type ReadCommandLine = CommandLine | { problem: string; about?: string }

/** `awaitstep <group> <command>`: the commands of each group, with their other spellings. */
const GROUPS: Record<string, Record<string, CommandName>> = {
  project: { ls: 'project-ls', list: 'project-ls', use: 'project-use' },
  workflow: {
    new: 'workflow-new',
    status: 'workflow-status',
    check: 'workflow-check',
    lowercase: 'workflow-lowercase',
    dev: 'workflow-dev',
    types: 'workflow-types',
    fetch: 'workflow-fetch',
    pull: 'workflow-pull',
    push: 'workflow-push',
  },
  node: {
    add: 'node-add',
    install: 'node-install',
    ls: 'node-ls',
    list: 'node-ls',
    rm: 'node-rm',
    remove: 'node-rm',
  },
}

/** The everyday commands, typed without their group. */
const SHORT: Record<string, CommandName> = {
  init: 'init',
  login: 'login',
  logout: 'logout',
  new: 'workflow-new',
  status: 'workflow-status',
  check: 'workflow-check',
  dev: 'workflow-dev',
  types: 'workflow-types',
  fetch: 'workflow-fetch',
  pull: 'workflow-pull',
  push: 'workflow-push',
}

/** The flags each command takes; any other is refused, never silently dropped. */
const FLAGS: Partial<Record<CommandName, readonly ('force' | 'all' | 'function')[]>> = {
  'workflow-new': ['function'],
  'workflow-pull': ['force'],
  'project-use': ['all'],
}
const FLAG_NAMES: Record<string, 'force' | 'all' | 'function'> = {
  '--function': 'function',
  '--force': 'force',
  '-f': 'force',
  '--all': 'all',
  '-a': 'all',
}

/** How many words may follow each command. */
const WORDS: Partial<Record<CommandName, number>> = {
  init: 1,
  'project-use': Infinity,
  'workflow-new': 2,
  'workflow-push': 1,
  'workflow-check': 1,
  'workflow-lowercase': 1,
  'workflow-dev': 1,
  'node-add': Infinity,
  'node-rm': Infinity,
}

/** The commands that do nothing without a word after them, and what that word is. */
const NEEDS_WORD: Partial<Record<CommandName, string>> = {
  'workflow-new': '<name>',
  'workflow-lowercase': '<folder>',
  'node-add': '<id>',
  'node-rm': '<id>',
}

export function readCommandLine(argv: readonly string[]): ReadCommandLine {
  const flags = argv.filter((word) => word.startsWith('-'))
  const words = argv.filter((word) => !word.startsWith('-'))
  const help = { command: 'help' as const, args: [], force: false, all: false, function: false }
  const asksHelp = flags.includes('--help') || flags.includes('-h') || words[0] === 'help'
  if (asksHelp) {
    const about = words[0] === 'help' ? words.slice(1) : words
    const topic = topicOf(about)
    // Help about a command that doesn't exist says so, with the nearest one.
    if (!topic && about[0]) return unknown(about[0])
    return { ...help, topic }
  }
  const [first, second] = words
  if (!first) {
    return flags.includes('--version') || flags.includes('-v')
      ? { ...help, command: 'version' }
      : help
  }

  const group = Object.hasOwn(GROUPS, first) ? GROUPS[first] : undefined
  // A group typed alone shows what it holds.
  if (group && !second) return { ...help, topic: first as 'project' | 'workflow' | 'node' }
  const command = group
    ? Object.hasOwn(group, second!)
      ? group[second!]
      : undefined
    : Object.hasOwn(SHORT, first)
      ? SHORT[first]
      : undefined
  if (!command && !group) return unknown(first)
  if (!command) {
    const known = Object.keys(group!)
    const meant = nearest(second!, known)
    const typedAs = group ? `${first} ${second}` : first
    return {
      problem: `Unknown command: ${typedAs}.${meant ? ` Did you mean \`awaitstep ${group ? `${first} ` : ''}${meant}\`?` : ''}`,
      ...(group && { about: first }),
    }
  }

  const typed = group ? `${first} ${second}` : first
  const args = words.slice(group ? 2 : 1)
  if (args.length > (WORDS[command] ?? 0)) {
    return {
      problem: `awaitstep ${typed} doesn’t take “${args[WORDS[command] ?? 0]}”`,
      about: typed,
    }
  }
  if (NEEDS_WORD[command] && args.length === 0) {
    return {
      problem: `${command === 'workflow-new' ? 'Add a name' : 'Say which'}: awaitstep ${typed} ${NEEDS_WORD[command]}`,
      about: typed,
    }
  }
  const allowed = FLAGS[command] ?? []
  const set = { force: false, all: false, function: false }
  for (const flag of flags) {
    const name = Object.hasOwn(FLAG_NAMES, flag) ? FLAG_NAMES[flag] : undefined
    if (!name || !allowed.includes(name)) {
      return { problem: `awaitstep ${typed} doesn’t take ${flag}`, about: typed }
    }
    set[name] = true
  }
  if (set.all && args.length > 0) {
    return { problem: `Give project names or --all, not both`, about: typed }
  }
  return { command, args, ...set }
}

function unknown(word: string): ReadCommandLine {
  const meant = nearest(word, [...Object.keys(SHORT), ...Object.keys(GROUPS)])
  return {
    problem: `Unknown command: ${word}.${meant ? ` Did you mean \`awaitstep ${meant}\`?` : ''}`,
  }
}

/** What help was asked about: a command, a group, or nothing that is known (the first screen). */
function topicOf(words: readonly string[]): CommandLine['topic'] {
  const [first, second] = words
  if (!first) return undefined
  if (Object.hasOwn(GROUPS, first)) {
    const group = GROUPS[first]!
    if (second && Object.hasOwn(group, second)) return group[second] as CommandLine['topic']
    return first as 'project' | 'workflow' | 'node'
  }
  return Object.hasOwn(SHORT, first) ? (SHORT[first] as CommandLine['topic']) : undefined
}
