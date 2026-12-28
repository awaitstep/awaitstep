import type { Context } from 'hono'
import {
  DEFAULT_NODE_LIMIT,
  NODE_LIMIT_RULE,
  isNodeLimit,
  nodeLimitProblem,
  type ArtifactIR,
  type ValidationError,
} from '@awaitstep/ir'
import type { AppEnv } from '../types.js'
import { envText, type EnvSource } from './test-session-env.js'
import { createLogger } from './logger.js'

const log = createLogger('node-limit')

/**
 * The install's node limit, checked once at startup: absent is the default,
 * and a value outside the bounds stops the server rather than being bent
 * into them, so a typo in `WORKFLOW_NODE_LIMIT` is seen at once.
 */
export function checkNodeLimit(value: number | undefined): number {
  if (value === undefined) return DEFAULT_NODE_LIMIT
  if (!isNodeLimit(value)) throw new Error(`WORKFLOW_NODE_LIMIT is ${value}. ${NODE_LIMIT_RULE}`)
  return value
}

/** `WORKFLOW_NODE_LIMIT` as the entry point read it; empty or unset is none. */
export function nodeLimitFromEnv(env: EnvSource): number | undefined {
  const raw = envText(env['WORKFLOW_NODE_LIMIT'])
  return raw ? Number(raw) : undefined
}

/**
 * The node limit of the request's organization: an extension's own, else the
 * install's. An extension's answer that is no whole number of at least one
 * (a plan lookup gone wrong, a row edited by hand) would refuse every save,
 * so the instance's limit applies instead, and the log says so.
 */
export async function nodeLimitFor(c: Context<AppEnv>): Promise<number> {
  const own = await c.get('policy').nodeLimit(c.get('organizationId'))
  if (own === null) return c.get('defaultNodeLimit')
  if (Number.isInteger(own) && own >= 1) return own
  log.warn(`An extension gave ${String(own)} as a node limit; the instance's limit applies`)
  return c.get('defaultNodeLimit')
}

/**
 * Whether saving `ir` goes past the organization's node limit, judged against
 * the `before` nodes the latest version holds (0 for a first version).
 */
export function saveNodeLimitProblem(
  ir: ArtifactIR,
  limit: number,
  before: number,
): ValidationError | null {
  return nodeLimitProblem(
    ir.kind === 'script' ? 'script' : 'workflow',
    ir.nodes.length,
    limit,
    before,
  )
}

/** How many nodes a stored document holds; 0 for none, or one that can't be read. */
export function storedNodeCount(doc: ArtifactIR | null): number {
  return Array.isArray(doc?.nodes) ? doc.nodes.length : 0
}

/** Said with a save refused for the node limit. */
export const TOO_MANY_NODES = 'Too many nodes'
