import type {
  AssistantAction,
  AssistantChangeList,
  AssistantReason,
  AssistantStatus,
} from '@awaitstep/ir'
import { plural } from '../plural'

// What the chat says of itself: fixed text around the Assistant's own words.

/** The line shown while a tool runs. */
const DOING: [prefix: RegExp, line: string][] = [
  [/^create_workflow$/, 'Creating the workflow'],
  [/^save_workflow$/, 'Building the workflow'],
  [/^(write|delete|commit)_project_file/, 'Writing the code'],
  [/^check_/, 'Checking it'],
  [/library/, 'Working in the Library'],
  [/^(read_skill|list_skills|list_nodes|get_node$)/, 'Looking up nodes'],
  [/^(get|list|read)_(workflow|project)/, 'Reading the workflow'],
  [/^(get|list)_(run|test_run)/, 'Reading the run'],
  [/variables?$/, 'Reading the variables'],
]

export function doingLine(tool: string | null): string {
  if (tool === null) return 'Thinking'
  return DOING.find(([pattern]) => pattern.test(tool))?.[1] ?? 'Working'
}

/** "Added 5 nodes", "Added 1 node, changed 2", "Changed 1 file". */
export function changesLine(list: AssistantChangeList): string {
  const nodes: [verb: string, count: number][] = [
    ['added', list.added.length],
    ['changed', list.changed.length],
    ['removed', list.removed.length],
  ]
  const parts = nodes
    .filter(([, count]) => count > 0)
    .map(([verb, count], i) => `${verb} ${i === 0 ? plural(count, 'node') : count}`)
  if (list.files.length > 0) parts.push(`changed ${plural(list.files.length, 'file')}`)
  const line = parts.join(', ')
  return line.charAt(0).toUpperCase() + line.slice(1)
}

/** "Stopped after 3 nodes": how far a stopped answer came. */
export function stoppedLine(changes: readonly AssistantChangeList[]): string {
  const nodes = changes.reduce((n, list) => n + list.added.length + list.changed.length, 0)
  return nodes > 0 ? `Stopped after ${plural(nodes, 'node')}` : 'Stopped'
}

export interface ActionWords {
  title: string
  line?: string
  button: string
  working: string
  done: string
  cancelled: string
  failed: string
  destructive?: boolean
}

export function actionWords({ kind, facts }: AssistantAction): ActionWords {
  const { name, isFunction, version, account, scheduled, versions, runs } = facts
  const noun = isFunction ? 'function' : 'workflow'
  switch (kind) {
    case 'deploy': {
      const what = version ? `v${version}` : 'it'
      const to = account ?? 'your account'
      return {
        title: `Deploy ${name}${version ? ` v${version}` : ''} to ${to}?`,
        ...(scheduled && { line: 'Its schedule starts right away.' }),
        button: version ? `Deploy v${version}` : 'Deploy',
        working: `Deploying ${what}`,
        done: `${version ? `v${version}` : name} is live on ${to}`,
        cancelled: 'Not deployed',
        failed: 'Couldn’t deploy it',
      }
    }
    case 'run':
      return {
        title: `Run ${name}${account ? ` on ${account}` : ''}?`,
        line: 'This is a real run. It can send messages and change data.',
        button: `Run ${noun}`,
        working: `Starting ${name}`,
        done: `Started ${name}`,
        cancelled: 'Not run',
        failed: 'Couldn’t run it',
      }
    case 'test':
      return {
        title: `Test ${name}?`,
        line: 'Calls to other services are real.',
        button: `Test ${noun}`,
        working: 'Testing',
        done: 'The test passed',
        cancelled: 'Not tested',
        failed: 'The test failed',
      }
    case 'take-down':
      return {
        title: `Take down ${name}${account ? ` from ${account}` : ''}?`,
        line: isFunction
          ? 'It stops answering.'
          : 'It stops answering, and runs still going there end.',
        button: 'Take down',
        working: `Taking down ${name}`,
        done: `Took down ${name}`,
        cancelled: 'Not taken down',
        failed: 'Couldn’t take it down',
        destructive: true,
      }
    case 'delete':
      return {
        title: `Delete ${name}?`,
        line: goesWithIt(versions ?? 0, runs ?? 0),
        button: `Delete ${noun}`,
        working: `Deleting ${name}`,
        done: `Deleted ${name}`,
        cancelled: 'Not deleted',
        failed: 'Couldn’t delete it',
        destructive: true,
      }
    case 'variables':
      return variablesWords(name, facts.variables ?? [])
    case 'publish': {
      const what = `${name} ${facts.publishes ?? ''}`.trim()
      return {
        title: `Publish ${what}?`,
        line: facts.usedBy
          ? `${plural(facts.usedBy, 'workflow or Library item', 'workflows and Library items')} ${facts.usedBy === 1 ? 'uses' : 'use'} it.`
          : 'Nothing uses it yet.',
        button: 'Publish',
        working: `Publishing ${what}`,
        done: `Published ${what}`,
        cancelled: 'Not published',
        failed: 'Couldn’t publish it',
      }
    }
  }
}

/** Which variables a workflow gets, and which of them are secrets, by name. */
function variablesWords(
  workflow: string,
  variables: NonNullable<AssistantAction['facts']['variables']>,
): ActionWords {
  const names = variables.map((v) => v.name)
  const secrets = variables.filter((v) => v.secret).map((v) => v.name)
  const what = names.length === 1 ? names[0]! : plural(names.length, 'variable')
  const lines = [
    ...(names.length > 1 ? [`${names.join(', ')}.`] : []),
    ...(secrets.length > 0
      ? [
          names.length === 1
            ? 'Its code can read this secret.'
            : `Its code can read ${secrets.length === 1 ? 'this secret' : 'these secrets'}: ${secrets.join(', ')}.`,
        ]
      : []),
  ]
  return {
    title: `Let ${workflow} use ${what}?`,
    ...(lines.length > 0 && { line: lines.join(' ') }),
    button: 'Allow',
    working: 'Adding',
    done: `${workflow} can use ${what}`,
    cancelled: 'Not added',
    failed: 'Couldn’t add it',
  }
}

function goesWithIt(versions: number, runs: number): string {
  const gone = [
    ...(versions > 0 ? [plural(versions, 'version')] : []),
    ...(runs > 0 ? [plural(runs, 'run')] : []),
  ]
  if (gone.length === 0) return 'This can’t be undone.'
  return `Its ${gone.join(' and ')} ${versions + runs === 1 ? 'goes' : 'go'} with it. This can’t be undone.`
}

/** What the one button of a problem does. */
export type ProblemFix = 'settings' | 'connect' | 'continue' | 'new-chat'

export interface ProblemWords {
  title: string
  line?: string
  fix?: ProblemFix
  button?: string
}

/** Why an answer did not come, or not whole, and what to do about it. */
export function problemWords(
  reason: Exclude<AssistantReason, 'stopped'>,
  { status, changed }: { status: AssistantStatus | undefined; changed: boolean },
): ProblemWords {
  const provider = status?.provider ?? 'The model’s provider'
  const canManage = status?.canManage ?? false
  const asked = status?.askName ?? 'An organization owner'
  const saved = changed ? 'Your draft is saved. ' : ''
  const kept = changed ? 'What it finished is in your draft.' : undefined
  const settings = { fix: 'settings', button: 'Open settings' } as const
  const again = { fix: 'continue', button: 'Try again' } as const
  const goOn = { fix: 'continue', button: 'Continue' } as const
  const cant = 'The Assistant can’t answer right now'
  switch (reason) {
    case 'key':
      return canManage
        ? {
            title: `${provider} refused the key`,
            line: 'It may have expired or been deleted.',
            ...settings,
          }
        : { title: cant, line: `${provider} refused the key. ${asked} can replace it.` }
    case 'credit':
      return canManage
        ? {
            title: `No credit left at ${provider}`,
            line: 'Add credit there, then try again.',
            ...again,
          }
        : { title: cant, line: `There is no credit left at ${provider}. ${asked} can add it.` }
    case 'model':
      return canManage
        ? {
            title: `${provider} doesn’t have this model`,
            line: 'Pick another one in settings.',
            ...settings,
          }
        : { title: cant, line: `${provider} doesn’t have this model. ${asked} can pick another.` }
    case 'no-tools':
      return canManage
        ? {
            title: 'This model can’t build workflows',
            line: 'It doesn’t support tools. Pick another one.',
            ...settings,
          }
        : { title: 'This model can’t build workflows', line: `${asked} can pick another.` }
    case 'no-model':
      return canManage
        ? { title: 'No model is connected', fix: 'connect', button: 'Connect a model' }
        : { title: 'No model is connected', line: `${asked} needs to connect a model first.` }
    case 'off':
      return canManage
        ? { title: 'The Assistant is off', line: 'Your chats are kept.', ...settings }
        : { title: 'The Assistant was turned off', line: 'Your chats are kept.' }
    case 'too-long':
      return {
        title: 'This chat is too long',
        line: `${saved ? 'Start a new one. Your draft is saved.' : 'Start a new one.'}`,
        fix: 'new-chat',
        button: 'New chat',
      }
    case 'busy':
      return {
        title: `${provider} isn’t answering`,
        line: `${saved}Try again in a moment.`,
        ...again,
      }
    case 'cut':
      return { title: 'The answer stopped halfway', line: kept, ...goOn }
    case 'closed':
      return { title: 'The answer was interrupted', line: kept, ...goOn }
    case 'limit':
      return {
        title: 'Paused after a lot of work',
        line: 'Check what it did so far, then continue.',
        ...goOn,
      }
    case 'refused':
      return { title: `${provider} declined to answer this`, line: 'Ask it another way.' }
    case 'error':
      return {
        title: 'Couldn’t finish this answer',
        line: `${saved}Try again in a moment.`,
        ...again,
      }
  }
}
