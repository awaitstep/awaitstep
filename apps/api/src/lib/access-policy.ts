import type { OssFeature, DeployLogging } from '@awaitstep/ir'
import type { AssistantModelSecrets } from '@awaitstep/db'
import type { AppExtension } from '../types.js'
import { signInChallengeOf, type SignInChallenge } from './sign-in-challenge.js'

/**
 * Who may come in, and what they may do first: the install's own rules, from
 * the one extension that sets them (a self-hosted install's Instance
 * settings). Each answers why not, or null. Without one, anyone may sign up,
 * sign in and create organizations.
 */
export interface AccessPolicy {
  /** Why `email` may not create an account; `verified` is whether the address is proven theirs. */
  signUpProblem(email: string, verified: boolean): Promise<string | null>
  /** Why this account may not start a session. */
  signInProblem(user: {
    id: string
    email: string
    emailVerified?: boolean | null
  }): Promise<string | null>
  /**
   * Whether a sign-in link to `email` is quietly not mailed. The answer looks
   * the same as a sent one, so the page tells nobody which addresses get in.
   */
  emailLinkWithheld(email: string): Promise<boolean>
  /** Whether this person must add a second step before anything else. */
  secondStepMissing(user: { id: string; twoFactorEnabled?: boolean | null }): Promise<boolean>
  /** Why this person may not create an organization. */
  createOrganizationProblem(user: { id: string }): Promise<string | null>
  /** Why an invitation to `email` would be one it can't use. */
  inviteProblem(email: string): Promise<string | null>
  /** Why this person may not delete their account. */
  deleteUserProblem(userId: string): Promise<string | null>
  /** A session was created. Never throws: a failure is the policy's to log. */
  signedIn(userId: string): Promise<void>
  /** The short code the sign-in page shows a refusal by, when it has one. */
  refusalCode(message: string): string | undefined
}

/** No rules: everyone in, nothing first. */
export const OPEN_ACCESS: AccessPolicy = {
  signUpProblem: async () => null,
  signInProblem: async () => null,
  emailLinkWithheld: async () => false,
  secondStepMissing: async () => false,
  createOrganizationProblem: async () => null,
  inviteProblem: async () => null,
  deleteUserProblem: async () => null,
  signedIn: async () => {},
  refusalCode: () => undefined,
}

/**
 * What an extension may change while the app runs: switches turned off since
 * startup, whether audit events are written, the node registry, what a
 * deployed Worker records, and what it tells the dashboard. Read on every
 * request, so each answers from a cache.
 */
export interface ExtensionSettings {
  /** Open-source features switched off now, on top of startup's. */
  disabledFeatures?(): Promise<readonly OssFeature[]>
  /** Whether new audit events are written. */
  auditOn?(): Promise<boolean>
  /** The node registry to use over the configured one, or null for it. */
  registryUrl?(): Promise<string | null>
  /**
   * What a Worker this install deploys records when its workflow's settings
   * say nothing, or null for the provider's built-in default.
   */
  deployLogging?(): Promise<DeployLogging | null>
  /**
   * The most nodes a workflow or function of this organization may hold, or
   * null for the install's configured limit. Self-host answers with the
   * Instance settings value, Cloud with the organization's plan.
   */
  nodeLimit?(organizationId: string): Promise<number | null>
  /** The model that answers for organizations without one of their own, with its key; null for none. */
  assistantModel?(): Promise<AssistantModelSecrets | null>
  /** Shown in `GET /api/instance` → `ext[<id>]`; no session, so nothing about people. */
  publicInfo?(): Promise<Record<string, unknown>>
}

/** The access policy and live settings the app runs by, gathered from its extensions. */
export interface AppPolicy {
  access: AccessPolicy
  /** What a sign-in must answer before it starts, when an extension asks. */
  signInChallenge: SignInChallenge | undefined
  disabledFeatures(): Promise<readonly OssFeature[]>
  auditOn(): Promise<boolean>
  registryUrl(): Promise<string | null>
  deployLogging(): Promise<DeployLogging | null>
  /** The extension's node limit for an organization, or null for the configured one. */
  nodeLimit(organizationId: string): Promise<number | null>
  /** The extension's model for organizations without one of their own, or null. */
  assistantModel(): Promise<AssistantModelSecrets | null>
}

/** The one extension's access policy: two would leave no single answer, so that is refused. */
export function accessPolicyOf(extensions: readonly AppExtension[]): AccessPolicy {
  const setting = extensions.filter((extension) => extension.access)
  if (setting.length > 1) {
    throw new Error(
      `Only one extension may set the access policy; ${setting.map((e) => e.id).join(', ')} do`,
    )
  }
  return setting[0]?.access ?? OPEN_ACCESS
}

const NONE_OFF: readonly OssFeature[] = []

/** The app's policy: the extensions' answers combined, open and on where none answers. */
export function appPolicyOf(extensions: readonly AppExtension[]): AppPolicy {
  const settings = extensions.flatMap((extension) =>
    extension.settings ? [extension.settings] : [],
  )
  const registries = settings.filter((s) => s.registryUrl)
  if (registries.length > 1) {
    throw new Error('Only one extension may choose the node registry')
  }
  const logging = settings.filter((s) => s.deployLogging)
  if (logging.length > 1) {
    throw new Error('Only one extension may choose what a deployed Worker records')
  }
  const nodeLimits = settings.filter((s) => s.nodeLimit)
  if (nodeLimits.length > 1) {
    throw new Error('Only one extension may set the node limit')
  }
  const assistantModels = settings.filter((s) => s.assistantModel)
  if (assistantModels.length > 1) {
    throw new Error('Only one extension may set the Assistant’s model')
  }
  // The combined list, kept while every extension answers with the same list:
  // the caller caches by identity, so an unchanged answer is the same array.
  let combined: { from: readonly (readonly OssFeature[])[]; list: readonly OssFeature[] } | null =
    null
  return {
    access: accessPolicyOf(extensions),
    signInChallenge: signInChallengeOf(extensions),
    async disabledFeatures() {
      const lists = await Promise.all(settings.map((s) => s.disabledFeatures?.() ?? NONE_OFF))
      const same =
        combined?.from.length === lists.length &&
        lists.every((list, i) => list === combined!.from[i])
      if (!same) combined = { from: lists, list: lists.length === 1 ? lists[0]! : lists.flat() }
      return combined!.list
    },
    async auditOn() {
      const answers = await Promise.all(settings.map((s) => s.auditOn?.() ?? true))
      return answers.every(Boolean)
    },
    async registryUrl() {
      return (await registries[0]?.registryUrl?.()) ?? null
    },
    async deployLogging() {
      return (await logging[0]?.deployLogging?.()) ?? null
    },
    async nodeLimit(organizationId) {
      return (await nodeLimits[0]?.nodeLimit?.(organizationId)) ?? null
    },
    async assistantModel() {
      return (await assistantModels[0]?.assistantModel?.()) ?? null
    },
  }
}
