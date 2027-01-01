/** What a typed command line asks for, whichever of its spellings was used. */
export type CommandName =
  | 'help'
  | 'login'
  | 'logout'
  | 'project-ls'
  | 'project-use'
  | 'workflow-status'
  | 'workflow-check'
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
}

export type ReadCommandLine = CommandLine | { problem: string }

/** `awaitstep <group> <command>`: the commands of each group, with their other spellings. */
const GROUPS: Record<string, Record<string, CommandName>> = {
  project: { ls: 'project-ls', list: 'project-ls', use: 'project-use' },
  workflow: {
    status: 'workflow-status',
    check: 'workflow-check',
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
  login: 'login',
  logout: 'logout',
  status: 'workflow-status',
  check: 'workflow-check',
  dev: 'workflow-dev',
  types: 'workflow-types',
  fetch: 'workflow-fetch',
  pull: 'workflow-pull',
  push: 'workflow-push',
}

/** The flags each command takes; any other is refused, never silently dropped. */
const FLAGS: Partial<Record<CommandName, readonly ('force' | 'all')[]>> = {
  'workflow-pull': ['force'],
  'project-use': ['all'],
}
const FLAG_NAMES: Record<string, 'force' | 'all'> = {
  '--force': 'force',
  '-f': 'force',
  '--all': 'all',
  '-a': 'all',
}

/** How many words may follow each command. */
const WORDS: Partial<Record<CommandName, number>> = {
  'project-use': Infinity,
  'workflow-push': 1,
  'workflow-check': 1,
  'workflow-dev': 1,
  'node-add': Infinity,
  'node-rm': Infinity,
}

/** The commands that do nothing without a word after them, and what that word is. */
const NEEDS_WORD: Partial<Record<CommandName, string>> = {
  'node-add': '<id>',
  'node-rm': '<id>',
}

export function readCommandLine(argv: readonly string[]): ReadCommandLine {
  const flags = argv.filter((word) => word.startsWith('-'))
  const words = argv.filter((word) => !word.startsWith('-'))
  const help = { command: 'help' as const, args: [], force: false, all: false }
  if (flags.includes('--help') || flags.includes('-h')) return help
  const [first, second] = words
  if (!first || first === 'help') return help

  const group = Object.hasOwn(GROUPS, first) ? GROUPS[first] : undefined
  if (group && !second) {
    return { problem: `Add a command: awaitstep ${first} <${commandsOf(first)}>` }
  }
  const command = group
    ? Object.hasOwn(group, second!)
      ? group[second!]
      : undefined
    : Object.hasOwn(SHORT, first)
      ? SHORT[first]
      : undefined
  if (!command) {
    return {
      problem: group
        ? `Unknown command: ${first} ${second}. Try: awaitstep ${first} <${commandsOf(first)}>`
        : `Unknown command: ${first}`,
    }
  }

  const typed = group ? `${first} ${second}` : first
  const args = words.slice(group ? 2 : 1)
  if (args.length > (WORDS[command] ?? 0)) {
    return { problem: `awaitstep ${typed} doesn’t take “${args[WORDS[command] ?? 0]}”` }
  }
  if (NEEDS_WORD[command] && args.length === 0) {
    return { problem: `Say which: awaitstep ${typed} ${NEEDS_WORD[command]}` }
  }
  const allowed = FLAGS[command] ?? []
  const set = { force: false, all: false }
  for (const flag of flags) {
    const name = Object.hasOwn(FLAG_NAMES, flag) ? FLAG_NAMES[flag] : undefined
    if (!name || !allowed.includes(name)) {
      return { problem: `awaitstep ${typed} doesn’t take ${flag}` }
    }
    set[name] = true
  }
  if (set.all && args.length > 0) {
    return { problem: `Give project names or --all, not both` }
  }
  return { command, args, ...set }
}

function commandsOf(group: string): string {
  const names = GROUPS[group] ?? {}
  // One spelling per command: the first listed.
  const seen = new Set<CommandName>()
  return Object.keys(names)
    .filter((name) => !seen.has(names[name]!) && seen.add(names[name]!))
    .join(' | ')
}
