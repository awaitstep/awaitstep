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
      `Writes ${CONFIG} with the address of your AwaitStep instance.`,
      'Run it once, at the root of your repository.',
      'Your workflows go in the folder awaitstep/. To use another folder, set "dir" in the file.',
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
      'Opens your instance in the browser, where you allow the CLI to sign in.',
      'Back here, pick the projects this repository uses.',
      'The sign-in is kept on this computer, never in your repository.',
    ],
  },
  {
    command: 'logout',
    group: 'setup',
    usage: 'logout',
    summary: 'Forget the sign-in on this computer',
    detail: [
      'Removes the sign-in from this computer. Your files stay as they are.',
      'To end its access too, disconnect it on the instance: Your account → Connected apps.',
    ],
    offline: true,
  },
  {
    command: 'project-ls',
    group: 'project',
    usage: 'project ls',
    summary: 'List the projects and workspaces this sign-in can reach',
    detail: [
      'Lists every project and workspace this sign-in can reach.',
      'To change what it can reach, run `awaitstep login` again.',
    ],
  },
  {
    command: 'project-use',
    group: 'project',
    usage: 'project use [organization/project…] [--all]',
    summary: 'Pick the projects this repository uses',
    detail: [
      'Without names, shows a list where you tick the projects.',
      `Your choice is saved in ${CONFIG}, and a pull copies only those projects.`,
      'Folders you already pulled stay.',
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
      'Copies every workflow in the projects you picked, each into its own folder:',
      '  organization/project/workspace/workflow',
      'Also brings the nodes and Library items they use, and types for your editor.',
      'A workflow you changed here is left as it is, and the pull tells you which.',
    ],
    options: [['--force, -f', 'Discard your edits and added files in every workflow']],
  },
  {
    command: 'workflow-fetch',
    group: 'workflow',
    usage: 'fetch',
    summary: 'Show which workflows changed on the instance',
    detail: [
      'Compares your pulled workflows with the instance and lists the ones that changed there.',
      'Leaves your files alone. Only the Library copies and editor types are updated.',
    ],
  },
  {
    command: 'workflow-new',
    group: 'workflow',
    usage: 'new <name> [folder] [--function]',
    summary: 'Start a new workflow in its own folder',
    detail: [
      'Makes a folder with a workflow.ts and the code of one step, for you to edit.',
      'It goes in the workspace folder you are in, or the one you add after the name:',
      '  organization/project/workspace',
      'The workflow isn’t on the instance until you push.',
    ],
    options: [
      ['--function', 'Start a Function instead of a workflow. You can’t change this later'],
    ],
    examples: [
      ['new "Order follow-up"', 'Start it in the workspace folder you are in'],
      ['new "Order lookup" awaitstep/acme/billing/default --function', 'Start a Function'],
    ],
    offline: true,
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
      'Checks your files with the same rules the instance uses when it saves a workflow.',
      'An error means a push would be refused, and the command exits with 1.',
      'A warning doesn’t stop a push, but it can stop a deploy.',
    ],
    examples: [
      ['check', 'Check every workflow'],
      ['check awaitstep/acme/billing/main/invoice', 'Check one folder'],
    ],
    offline: true,
  },
  {
    command: 'workflow-lowercase',
    group: 'workflow',
    usage: 'workflow lowercase <folder>',
    summary: 'Move an older workflow to lowercase names in code',
    detail: [
      'In a workflow made before lowercase names, a node named “Sunny” is `Sunny` in code.',
      'This rewrites the workflow’s files so it is `sunny`, as in a workflow made today.',
      'It renames step functions and what reads a node by name. Names on the canvas stay.',
      'A Function keeps the names it returns. Comments in workflow.ts are lost.',
      'Run `awaitstep check` afterwards, then push.',
    ],
    examples: [['workflow lowercase awaitstep/acme/billing/main/invoice', 'Move one workflow']],
    offline: true,
  },
  {
    command: 'workflow-dev',
    group: 'workflow',
    usage: 'dev [folder]',
    summary: 'Open your workflows on a local canvas',
    detail: [
      'Opens a page that draws your workflows and updates when a file changes.',
      'You can move nodes and change their names and inputs. Save writes that to your files.',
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
      'Writes types for the code in your workflow folders, so your editor can check it.',
      'A pull or fetch does this for you. Run it after a fresh clone, or after you change',
      'the variables or resources in a workflow.ts.',
    ],
    offline: true,
  },
  {
    command: 'workflow-push',
    group: 'workflow',
    usage: 'push [folder]',
    summary: 'Save your changes to the instance',
    detail: [
      'Saves each workflow you changed to the instance. It doesn’t deploy.',
      'It updates the workflow’s current version. If that version was ever deployed, it makes',
      'a new one.',
      'A workflow you started here is created on the instance, in the workspace of its folder.',
      'If a workflow also changed on the instance, its push is refused. To go on, commit your',
      'edits, run `awaitstep pull --force`, bring your edits back with git and push again.',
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
      `Downloads the node and adds it to ${LOCK}.`,
      'Then `awaitstep check`, the local canvas and your editor know its inputs.',
      'This doesn’t install it on your instance. Do that too before you push a workflow that uses it.',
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
      `Downloads every node in ${LOCK}, at the version listed there.`,
      'Run it after a fresh clone.',
    ],
  },
  {
    command: 'node-ls',
    group: 'node',
    usage: 'node ls',
    summary: 'List the installed nodes',
    detail: [`Lists the nodes in ${LOCK} and shows which are missing on this computer.`],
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
  workflow: '(you can also type awaitstep workflow <command>)',
}

const START = [
  ['awaitstep init <address>', 'once, at the root of your repository'],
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
    'Keep your AwaitStep workflows as files in your own repository.',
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
      ['--help, -h', 'Show this, or help for one command: awaitstep pull --help'],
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
    `To see what a command does, run awaitstep ${group} <command> --help.`,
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
    ...(one.offline ? ['', 'Works offline.'] : []),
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
