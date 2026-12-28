import type { AssistantProposedChange } from '@awaitstep/ir'
import { withoutUnseen } from '../../lib/unseen.js'
import type { Json } from './delta.js'

type Shown = NonNullable<AssistantProposedChange['settings']>[number]

/** Told apart by what they are of: a variable and a binding may share a name. */
const LISTS = { env: 'Variable', resources: 'Binding' } as const
const NAMES: Record<string, string> = { provider: 'Runs on', nameStyle: 'Names in code' }

/** Each setting of its own, by what it is called: a variable it declares, a binding, or a single word. */
function settingsByName(settings: Json): Map<string, string> {
  return new Map(
    Object.entries(settings).flatMap(([key, value]): [string, string][] => {
      if (value === undefined || value === null) return []
      const of = LISTS[key as keyof typeof LISTS]
      if (!of || !Array.isArray(value)) return [[NAMES[key] ?? key, words(value)]]
      return (value as Json[]).map(({ name, ...rest }) => [`${of} ${String(name)}`, words(rest)])
    }),
  )
}

function words(value: unknown): string {
  if (typeof value !== 'object' || value === null) return String(value)
  if (Array.isArray(value)) return JSON.stringify(value)
  return Object.entries(value)
    .filter(([, each]) => each !== undefined)
    .map(([key, each]) => `${key}: ${typeof each === 'string' ? each : JSON.stringify(each)}`)
    .join(', ')
}

/** What would change in a workflow's settings, for the person to read before they keep it. */
export function settingsChanged(before: Json, after: Json): Shown[] {
  const [was, now] = [settingsByName(before), settingsByName(after)]
  return [...new Set([...was.keys(), ...now.keys()])]
    .filter((name) => was.get(name) !== now.get(name))
    .map((name) => ({
      name: withoutUnseen(name),
      before: shown(was.get(name)),
      after: shown(now.get(name)),
    }))
}

const shown = (value: string | undefined) => (value === undefined ? null : withoutUnseen(value))
