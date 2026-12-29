import type { AssistantProposedChange } from '@awaitstep/ir'
import { canonicalJson } from '../../lib/graph-hash.js'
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

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null)

/** `onto` with only what differs between `was` and `now`: a variable or binding someone else added stays. */
export function withSettings(was: Json, now: Json, onto: Json): Json {
  const next = { ...onto }
  for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (same(was[key], now[key])) continue
    const value = Object.hasOwn(LISTS, key) ? withItems(was[key], now[key], onto[key]) : now[key]
    if (value === undefined) delete next[key]
    else next[key] = value
  }
  return next
}

function withItems(was: unknown, now: unknown, onto: unknown): Json[] | undefined {
  const [before, after, there] = [was, now, onto].map(itemsByName) as [Items, Items, Items]
  for (const name of new Set([...before.keys(), ...after.keys()])) {
    const item = after.get(name)
    if (same(before.get(name), item)) continue
    if (item) there.set(name, item)
    else there.delete(name)
  }
  return there.size > 0 || onto !== undefined ? [...there.values()] : undefined
}

type Items = Map<string, Json>

/** By name, and which one of that name: a workflow saved with two of one keeps both. */
function itemsByName(list: unknown): Items {
  const items: Items = new Map()
  for (const item of Array.isArray(list) ? (list as Json[]) : []) {
    let nth = 0
    while (items.has(JSON.stringify([item['name'], nth]))) nth++
    items.set(JSON.stringify([item['name'], nth]), item)
  }
  return items
}

/** Whether a setting that differs between `was` and `now` is by now neither: someone else changed it. */
export function settingsEdited(was: Json, now: Json, current: Json): boolean {
  const [before, after, is] = [was, now, current].map(settingsByName) as [
    Map<string, string>,
    Map<string, string>,
    Map<string, string>,
  ]
  return [...new Set([...before.keys(), ...after.keys()])].some(
    (name) =>
      before.get(name) !== after.get(name) &&
      is.get(name) !== before.get(name) &&
      is.get(name) !== after.get(name),
  )
}
