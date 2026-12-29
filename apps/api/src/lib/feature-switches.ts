import type { Context, MiddlewareHandler } from 'hono'
import type { OssFeature } from '@awaitstep/ir'
import type { AppEnv } from '../types.js'

/** What an agent app, or the person approving one, is told when this instance lets none sign in. */
export const AGENTS_SWITCHED_OFF = 'This instance doesn’t let agent apps sign in.'

/** What a request to a switched-off feature is told. Only features with routes of their own have one. */
const SWITCHED_OFF_REASONS = {
  agents: AGENTS_SWITCHED_OFF,
  assistant: 'The Assistant was turned off on this instance.',
  'connections.ownAccounts': 'This instance doesn’t connect Cloudflare accounts of your own.',
  'connections.apiTokens':
    'This instance connects Cloudflare accounts through OAuth only. Pasted API tokens aren’t accepted.',
} as const satisfies Partial<Record<OssFeature, string>>

type GatedFeature = keyof typeof SWITCHED_OFF_REASONS

/**
 * Whether this instance switches `feature` off. A route reached without the
 * app's context middleware throws rather than reading as "on": a gate must
 * never fail open.
 */
export function featureOff(c: Context<AppEnv>, feature: OssFeature): boolean {
  const disabled = c.get('disabledFeatures')
  if (!disabled) throw new Error('disabledFeatures is not set: the route runs outside createApp')
  return disabled.has(feature)
}

/** The refusal of a request that needs a switched-off feature: 403 with the reason. */
export function switchedOff(c: Context<AppEnv>, feature: GatedFeature): Response {
  return c.json({ error: SWITCHED_OFF_REASONS[feature] }, 403)
}

/** Refuses the route, before its body is read, when the instance switches `feature` off. */
export function requireFeature(feature: GatedFeature): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (featureOff(c, feature)) return switchedOff(c, feature)
    await next()
  }
}

/** The switches a pasted Cloudflare token needs, in the order their refusals win. */
const PASTED_TOKEN_FEATURES = [
  'connections.ownAccounts',
  'connections.apiTokens',
] as const satisfies readonly GatedFeature[]

/** The refusal of a pasted Cloudflare token on this instance, or null when one is accepted. */
export function pastedTokenRefusal(c: Context<AppEnv>): Response | null {
  const off = PASTED_TOKEN_FEATURES.find((feature) => featureOff(c, feature))
  return off ? switchedOff(c, off) : null
}

/** Refuses the route, before its body is read, when the instance accepts no pasted token. */
export function requirePastedTokens(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const refusal = pastedTokenRefusal(c)
    if (refusal) return refusal
    await next()
  }
}
