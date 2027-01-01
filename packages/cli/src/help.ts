import type { CommandName } from './command-line.js'

/** What help says about one command. */
export interface CommandHelp {
  command: Exclude<CommandName, 'help' | 'version'>
  /** The group it is listed under, and typed after: `workflow pull`. */
  group: 'setup' | 'project' | 'workflow' | 'node'
  /** As typed after `awaitstep`, with what it takes: `pull [--force]`. */
  usage: string
  /** One line for the list of commands. */
  summary: string
  /** What it does, in a few lines, for the command's own help. */
  detail: string[]
  options?: [flag: string, does: string][]
  examples?: [typed: string, does: string][]
  /** Works without reaching the instance. */
  offline?: boolean
}

const CONFIG = 'awaitstep.config.json'
const LOCK = 'awaitstep.lock.json'

export const COMMANDS: readonly CommandHelp[] = [
  {
    command: 'init',
    group: 'setup',
    usage: 'init [address]',
    summary: `Create ${CONFIG} in this folder`,
    detail: [
      `Writes ${CONFIG} with the address of your AwaitStep instance. Run it once, at the top of your repository.`,
      'Workflows are kept in the folder awaitstep/. To use another folder, set "dir" in the file.',
    ],
    examples: [
      ['init https://awaitstep.example.com', 'Use this instance'],
      ['init', 'Ask for the address'],
    ],
    offline: true,
  },
  {
    command: 'login',
    group: 'setup',
    usage: 'login',
    summary: 'Sign in to your instance in the browser',
    detail: [
      'Opens your instance in the browser, where you approve what the CLI may do. Then lists your projects so you can pick the ones this repository uses.',
      'The sign-in is kept on this computer, outside your repository.',
    ],
  },
  {
    command: 'logout',
    group: 'setup',
    usage: 'logout',
    summary: 'Forget the sign-in on this computer',
    detail: ['Removes the sign-in kept on this computer. Your files stay as they are.'],
    offline: true,
  },
  {
    command: 'project-ls',
    group: 'project',
    usage: 'project ls',
    summary: 'List the projects and workspaces you can reach',
    detail: ['Lists every project and workspace this sign-in can reach.'],
  },
  {
    command: 'project-use',
    group: 'project',
    usage: 'project use [organization/project…] [--all]',
    summary: 'Pick the projects this repository uses',
    detail: [
      `Saves your pick in ${CONFIG}. pull copies only the picked projects. With no names it shows a list to tick.`,
    ],
    options: [['--all, -a', 'Use every project this sign-in can reach']],
    examples: [
      ['project use', 'Tick projects in a list'],
      ['project use acme/billing acme/support', 'Pick two projects by name'],
      ['project use --all', 'Use every project'],
    ],
  },
  {
    command: 'workflow-pull',
    group: 'workflow',
    usage: 'pull [--force]',
    summary: 'Copy your workflows from the instance into folders',
    detail: [
      'Copies every workflow of the picked projects into organization/project/workspace/workflow folders, with the nodes and Library code they use and the types your editor needs.',
      'A workflow you changed here is left alone and named, so a pull never loses your edits.',
    ],
    options: [['--force, -f', 'Discard your edits and added files, and take the instance’s copy']],
  },
  {
    command: 'workflow-fetch',
    group: 'workflow',
    usage: 'fetch',
    summary: 'Show which workflows changed on the instance',
    detail: [
      'Compares your pulled workflows with the instance and names the ones that changed there. Your files are left alone.',
    ],
  },
  {
    command: 'workflow-status',
    group: 'workflow',
    usage: 'status',
    summary: 'Show what you changed since the last pull',
    detail: ['Lists the files you changed, added or removed in each workflow folder.'],
    offline: true,
  },
  {
    command: 'workflow-check',
    group: 'workflow',
    usage: 'check [folder]',
    summary: 'Find problems in your files before you push',
    detail: [
      'Reads your workflow folders the way a save does and lists what the instance would refuse, and what a deploy would refuse. Exits with 1 when a save would be refused.',
    ],
    examples: [
      ['check', 'Check every workflow'],
      ['check awaitstep/acme/billing/main/invoice', 'Check one folder'],
    ],
    offline: true,
  },
  {
    command: 'workflow-dev',
    group: 'workflow',
    usage: 'dev [folder]',
    summary: 'Open your workflows on a local canvas',
    detail: [
      'Serves a page on this computer that draws your workflows from the files and redraws when a file changes. You can move nodes and change a node’s name and inputs there; Save writes them to your files.',
      'Press Ctrl+C to stop it.',
    ],
    offline: true,
  },
  {
    command: 'workflow-types',
    group: 'workflow',
    usage: 'types',
    summary: 'Write the types your editor needs for workflow code',
    detail: [
      'Writes type files under .awaitstep/types and a tsconfig.json beside your workflows, so your editor knows env and what a step or handler can import. pull and fetch run it for you.',
    ],
    offline: true,
  },
  {
    command: 'workflow-push',
    group: 'workflow',
    usage: 'push [folder]',
    summary: 'Save your changes to the instance',
    detail: [
      'Saves each changed workflow as a new version on the instance. A workflow that changed on the instance since your pull is refused, so nobody’s work is overwritten: pull first.',
      'A push saves; it doesn’t deploy.',
    ],
    examples: [
      ['push', 'Save every changed workflow'],
      ['push awaitstep/acme/billing/main/invoice', 'Save one folder'],
    ],
  },
  {
    command: 'node-add',
    group: 'node',
    usage: 'node add <id>[@version]…',
    summary: 'Install a node from the registry into this repository',
    detail: [
      `Downloads the node, records it in ${LOCK} and lets check, dev and your editor know its inputs.`,
      'This installs the node here only. To push a workflow that uses it, the node must also be installed on your instance.',
    ],
    examples: [
      ['node add slack', 'Install the latest version'],
      ['node add slack@1.2.0 resend', 'Install two nodes, one at a set version'],
    ],
  },
  {
    command: 'node-install',
    group: 'node',
    usage: 'node install',
    summary: `Install the nodes listed in ${LOCK}`,
    detail: [
      `Downloads every node ${LOCK} lists, at the recorded version. Run it after cloning the repository.`,
    ],
  },
  {
    command: 'node-ls',
    group: 'node',
    usage: 'node ls',
    summary: 'List the installed nodes',
    detail: [`Lists the nodes in ${LOCK} and says which are missing on this computer.`],
    offline: true,
  },
  {
    command: 'node-rm',
    group: 'node',
    usage: 'node rm <id>…',
    summary: 'Remove an installed node',
    detail: [`Removes the node from this repository and from ${LOCK}.`],
    offline: true,
  },
]

const GROUP_TITLES: Record<CommandHelp['group'], string> = {
  setup: 'Set up',
  project: 'Projects',
  workflow: 'Workflows',
  node: 'Nodes',
}

const GROUP_NOTES: Partial<Record<CommandHelp['group'], string>> = {
  workflow: 'Also as awaitstep workflow <command>.',
}

const START = [
  ['awaitstep init <address>', 'once, at the top of your repository'],
  ['awaitstep login', 'sign in and pick your projects'],
  ['awaitstep pull', 'copy your workflows into folders'],
  ['awaitstep dev', 'see them on a canvas while you edit the files'],
  ['awaitstep check', 'find problems before you push'],
  ['awaitstep push', 'save your changes to the instance'],
] as const

function rows(pairs: readonly (readonly [string, string])[], indent = '  '): string[] {
  const width = Math.max(...pairs.map(([left]) => left.length))
  return pairs.map(([left, right]) => `${indent}${left.padEnd(width)}  ${right}`)
}

const summaryOf = (one: CommandHelp) => `${one.summary}${one.offline ? ' (offline)' : ''}`

function groupLines(group: CommandHelp['group']): string[] {
  const note = GROUP_NOTES[group]
  return [
    `${GROUP_TITLES[group]}${note ? `  ${note}` : ''}`,
    ...rows(
      COMMANDS.filter((one) => one.group === group).map((one) => [one.usage, summaryOf(one)]),
    ),
  ]
}

/** The first screen: how to start, then every command in one line. */
export function overview(): string {
  return [
    'awaitstep: work on your AwaitStep workflows as files in your own repository',
    '',
    'Usage: awaitstep <command> [options]',
    '',
    'Start here',
    ...rows(START.map(([typed, why], index) => [`${index + 1}. ${typed}`, why])),
    '',
    ...(['setup', 'project', 'workflow', 'node'] as const).flatMap((group) => [
      ...groupLines(group),
      '',
    ]),
    'Options',
    ...rows([
      ['--help, -h', 'Show this, or what one command does: awaitstep pull --help'],
      ['--version, -v', 'Show the version'],
    ]),
    '',
  ].join('\n')
}

/** What one group holds: `awaitstep node --help`. */
export function groupHelp(group: 'project' | 'workflow' | 'node'): string {
  return [
    `Usage: awaitstep ${group} <command>`,
    '',
    ...rows(
      COMMANDS.filter((one) => one.group === group).map((one) => [
        one.usage.replace(new RegExp(`^${group} `), ''),
        summaryOf(one),
      ]),
    ),
    '',
    `Run awaitstep ${group} <command> --help for what a command does.`,
    '',
  ].join('\n')
}

/** What one command does, its options and examples. */
export function commandHelp(command: CommandHelp['command']): string {
  const one = COMMANDS.find((each) => each.command === command)!
  return [
    `Usage: awaitstep ${one.usage}`,
    '',
    ...one.detail,
    ...(one.offline ? ['', 'Works offline: it never reaches the instance.'] : []),
    ...(one.options ? ['', 'Options', ...rows(one.options)] : []),
    ...(one.examples
      ? ['', 'Examples', ...rows(one.examples.map(([typed, does]) => [`awaitstep ${typed}`, does]))]
      : []),
    '',
  ].join('\n')
}

/** How far apart two words are, in letters changed, added or dropped. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_unused, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(
        row[j]! + 1,
        next[j - 1]! + 1,
        row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
    }
    row = next
  }
  return row[b.length]!
}

/** The known word a mistyped one most likely meant, or null when none is close. */
export function nearest(typed: string, known: readonly string[]): string | null {
  const ranked = known
    .map((word) => ({ word, far: distance(typed.toLowerCase(), word) }))
    .sort((a, b) => a.far - b.far)
  const best = ranked[0]
  return best && best.far <= Math.max(1, Math.floor(best.word.length / 3)) ? best.word : null
}
