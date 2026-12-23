import { maskNonCode } from '@awaitstep/ir'

/** The binding kinds an undeclared `env.NAME` can be taken for, by how its name starts. */
export type GuessedBindingType =
  | 'kv'
  | 'd1'
  | 'r2'
  | 'queue'
  | 'ai'
  | 'vectorize'
  | 'analytics_engine'
  | 'hyperdrive'
  | 'browser'
  | 'service'

export interface GuessedBinding {
  name: string
  type: GuessedBindingType
}

const KIND_BY_NAME: ReadonlyArray<{ name: RegExp; type: GuessedBindingType }> = [
  { name: /^KV\w*$/, type: 'kv' },
  { name: /^DB\w*$/, type: 'd1' },
  { name: /^BUCKET\w*$/, type: 'r2' },
  { name: /^QUEUE\w*$/, type: 'queue' },
  { name: /^AI(?:_\w+)?$/, type: 'ai' },
  { name: /^VECTORIZE\w*$/, type: 'vectorize' },
  { name: /^ANALYTICS\w*$/, type: 'analytics_engine' },
  { name: /^HYPERDRIVE\w*$/, type: 'hyperdrive' },
  { name: /^BROWSER$/, type: 'browser' },
  { name: /^SERVICE\w*$/, type: 'service' },
]

// A name ending like a setting (`DB_URL`, `AI_GATEWAY_TOKEN`) is a variable or secret.
const VALUE_NAME =
  /_(?:URL|URI|HOST|PORT|ENDPOINT|TOKEN|KEY|SECRET|PASSWORD|USER|USERNAME|ID|NAME|PREFIX|REGION|VERSION|MODE|ENV)$/

// `env.NAME`, also as `context.env.NAME` or `env?.NAME`.
const ENV_READ = /(?<![\w$])env\s*\??\.\s*([A-Za-z_$][\w$]*)/g
// The member read on it, past a TypeScript `!` or a closing `as Type)`. A type's `<…>` is
// bounded, so a read never scans the rest of the code: every read costs the same.
const MEMBER =
  /(?:\s*!(?!=))?(?:\s+as\s+[A-Za-z_$][\w$.]*(?:<[^<>()\n]{0,200}>)?\s*\))?\s*\??\.\s*([A-Za-z_$][\w$]*)/y

// What code does with a string: calling one of these on `env.NAME` reads a setting, not a
// resource. A fixed list, so the canvas and a deploy judge alike whatever their runtime.
const STRING_MEMBERS: ReadonlySet<string> = new Set([
  'length',
  'trim',
  'trimStart',
  'trimEnd',
  'split',
  'slice',
  'substring',
  'startsWith',
  'endsWith',
  'includes',
  'indexOf',
  'lastIndexOf',
  'toLowerCase',
  'toUpperCase',
  'replace',
  'replaceAll',
  'padStart',
  'padEnd',
  'charAt',
  'charCodeAt',
  'codePointAt',
  'concat',
  'repeat',
  'normalize',
  'localeCompare',
  'match',
  'matchAll',
  'at',
  'toString',
  'valueOf',
])

/**
 * The bindings code uses without declaring them: `env.NAME` whose name starts
 * the way a kind's does (`DB…` for D1, `KV…`, `AI`…), in code. Comments and
 * strings are not code; a name ending like a setting (`DB_URL`, `AI_…_TOKEN`)
 * is a variable or secret; and a read that calls a string method
 * (`env.KV_PREFIX.trim()`) reads a string. Any other read counts: a method
 * call (`env.DB.prepare(…)`), and the binding handed on whole
 * (`drizzle(env.DB)`, `const db = env.DB`). A service's RPC methods may be
 * named anything, so any method on one counts.
 *
 * The one rule behind the canvas's Bindings panel, a deploy, a test run and
 * local dev, so they always find the same bindings.
 */
export function guessedBindingUses(code: string): GuessedBinding[] {
  const masked = maskNonCode(code)
  const found = new Map<string, GuessedBinding>()
  for (const match of masked.matchAll(ENV_READ)) {
    const name = match[1]!
    const type = KIND_BY_NAME.find((kind) => kind.name.test(name))?.type
    if (!type || VALUE_NAME.test(name)) continue
    MEMBER.lastIndex = match.index! + match[0].length
    const member = MEMBER.exec(masked)?.[1]
    if (member !== undefined && type !== 'service' && STRING_MEMBERS.has(member)) continue
    const key = `${type}:${name}`
    if (!found.has(key)) found.set(key, { name, type })
  }
  return [...found.values()]
}
