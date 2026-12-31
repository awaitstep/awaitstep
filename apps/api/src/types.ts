import type { SendOutcome } from './lib/email-transport.js'
import type { AssistantCaller } from './lib/assistant-call.js'
import type { AssistantOptions } from './assistant/runtime.js'
import type { Alerts, RaiseAlert } from './lib/alerts/index.js'
import type { RunReports } from './lib/run-reports.js'
import type { Hono } from 'hono'
import type { AccessPolicy, AppPolicy, ExtensionSettings } from './lib/access-policy.js'
import type { MakeFirstPlace } from './lib/first-place.js'
import type { SignInChallenge } from './lib/sign-in-challenge.js'
import type { OssFeature, ReleaseNote } from '@awaitstep/ir'
import type {
  AlertStore,
  DatabaseAdapter,
  Workflow,
  WorkflowScope,
  ConnectionPlace,
  WorkspaceChip,
  LibraryItemAccess,
} from '@awaitstep/db'
import type { EmailBudget } from './lib/email-budget.js'
import type { WranglerDeployer } from '@awaitstep/provider-cloudflare'
import type { TestSessionRunner } from '@awaitstep/codegen'
import type { ImageStore } from '@awaitstep/storage'
import type { TestSessionLimits } from './lib/test-session-policy.js'
import type { ProviderFactory } from './lib/provider-registry.js'
import type { CloudflareOAuthRuntime } from './lib/cloudflare-oauth-config.js'
import type { OAuthTokenVerifier } from './mcp/oauth-tokens.js'
import type { McpOffer } from './mcp/server.js'
import type { AppNodeRegistry, ExtensionNode } from './lib/node-registry.js'
import type { RemoteNodeRegistry } from './lib/remote-node-registry.js'
import type {
  AccountProviders,
  KeyLevel,
  KeyPermissions,
  OrgRole,
  ProjectRole,
  WorkspaceRole,
} from '@awaitstep/ir'

/**
 * The calling access key, as auth resolved it: its level, the grid it carries,
 * and the LIVE scope set it reaches — the project ids for a project-level key,
 * the workspace ids for a workspace-level key (both empty for an organization
 * key). The addressed place is matched against the set by the scope
 * middleware. Null for a session.
 */
export interface ApiKeyContext {
  id: string
  /**
   * `oauth`: an agent app acting through the grant a person gave it (MCP).
   * `assistant`: the Assistant acting for the person it answers.
   */
  source: 'key' | 'oauth' | 'assistant'
  /** The key's name and its "ask_p1…a71d" form, for the audit log (B7). */
  name: string
  display: string
  level: KeyLevel
  permissions: KeyPermissions
  /** Live project ids a project-level key reaches; empty for the other levels. */
  projectScopes: string[]
  /** Live workspace ids a workspace-level key reaches; empty for the other levels. */
  workspaceScopes: string[]
  /** A workspace-level key's owning project; null for the other levels. */
  keyProjectId: string | null
  expiresAt: string | null
}

/** An invitation email: where the link goes and what the card says. */
export interface InvitationEmail {
  to: string
  url: string
  orgName: string
  inviterName: string
  role: string
  /** "Sales in Project 101 (Editor)", or null for an org-wide role. */
  place: string | null
  /** The same place by its names; `workspaceName` is absent for a role on the whole project. */
  workspaceName?: string
  projectName?: string
  /** The role in that place. */
  placeRole?: string
  expiresAt: string
}

/** A sign-in link to mail, with where and when it was asked for. */
export interface MagicLinkMail {
  email: string
  url: string
  token: string
  /** "Chrome on macOS", from the request that asked; absent when it says nothing. */
  device?: string
  requestedAt?: string
}

/** The note to an inviter that someone asked for a new invite after theirs expired. */
export interface InviteRequestEmail {
  to: string
  url: string
  orgName: string
  askerEmail: string
}

/** To a workspace admin: a Viewer asked them for edit access (B8). */
export interface AccessRequestEmail {
  to: string
  url: string
  askerName: string
  askerEmail?: string
  workspaceName: string
  projectName: string
}

/** To a workflow's watchers: a run failed, the first time in its hour (B8). */
export interface RunFailedEmail {
  to: string
  url: string
  workflowName: string
  stepName: string | null
  /** "Project 101 · Sales". */
  placeName: string
  projectName?: string
  workspaceName?: string
  /** A call to a function failed, not a workflow run. */
  call?: boolean
  /** What went wrong, e.g. "Answered 500" or why no answer came. */
  errorMessage?: string
  /** The workflow's or function's own page. */
  workflowUrl?: string
}

/** How the app sends mail; the entry points decide with what, and may log instead. */
export interface AppEmails {
  /** The web page for an invitation, from its id. */
  inviteUrl(invitationId: string): string
  /** The org's Members page, for the inviter. */
  membersUrl(orgSlug: string): string
  /** The org's Inbox. */
  inboxUrl(orgSlug: string): string
  /** A workspace's Runs page. */
  runsUrl(slugs: { org: string; project: string; workspace: string }): string
  /** A workflow's or function's own page. */
  workflowUrl(
    slugs: { org: string; project: string; workspace: string },
    workflowId: string,
  ): string
  sendInvitation(data: InvitationEmail): Promise<void>
  sendInviteRequest(data: InviteRequestEmail): Promise<void>
  sendAccessRequest(data: AccessRequestEmail): Promise<void>
  sendRunFailed(data: RunFailedEmail): Promise<void>
  /** The web app's sign-in page. */
  signInUrl(): string
  /**
   * An extension's own email, rendered with the app's name and origin; true
   * when a mail service sent it, false when there is none.
   */
  sendRendered(
    to: string,
    render: (brand: { appName?: string; appUrl?: string }) => Promise<RenderedEmail>,
  ): Promise<boolean>
  /**
   * The same email to each address on its own, as one request: all are taken
   * or none is. `refused` when trying again can't help. Absent where there is
   * no mail service.
   */
  sendRenderedEach?(
    to: readonly string[],
    render: (brand: { appName?: string; appUrl?: string }) => Promise<RenderedEmail>,
    options: { idempotencyKey: string },
  ): Promise<SendOutcome>
}

/** A rendered email: what `@awaitstep/email`'s renderers return. */
export interface RenderedEmail {
  html: string
  text: string
  subject: string
}

export interface AppEnv {
  Variables: {
    db: DatabaseAdapter
    userId: string
    organizationId: string
    /** Set by requireOrganization, for a session. */
    organization: { name: string; slug: string } | undefined
    projectId: string
    /** Set by requireProject when the request names a workspace, and by requireWorkspace. */
    workspaceId: string | undefined
    /** The named workspace as the dashboard draws it, from the same read; set by requireProject only. */
    workspace: WorkspaceChip | undefined
    /** The names of the project and workspace the scope middleware resolved, for the audit log. */
    projectName: string | undefined
    /** Set by requireProjectParam only. */
    projectSlug: string | undefined
    workspaceName: string | undefined
    /**
     * The caller's role in the organization, from the same read that
     * resolved the scope. For an access key it is the creator's: a key acts with
     * the standing of whoever minted it.
     */
    orgRole: OrgRole | null
    /**
     * The caller's effective roles at the project and workspace the request
     * names, resolved by @awaitstep/ir from the rows the scope read returned.
     * Null where the request names no such level, or they hold no role.
     */
    projectRole: ProjectRole | null
    workspaceRole: WorkspaceRole | null
    user: {
      id: string
      email: string
      name?: string
      emailVerified?: boolean
      twoFactorEnabled?: boolean | null
    } | null
    session: { id: string; userId: string; expiresAt: Date; createdAt?: Date | string } | null
    /** The route's workflow, without its variables, trigger code, dependencies or legacy deploy config. */
    workflow: WorkflowScope | undefined
    /** The whole row, once a handler asked for it (`wideWorkflow`): never set by a middleware. */
    workflowRow: Workflow | undefined
    /** Set by requireLibraryItemAccess: the item, its owner and the caller's rows there. */
    libraryItem: LibraryItemAccess | undefined
    /** What's new, newest first: the app's notes and the extensions'. */
    releaseNotes: readonly ReleaseNote[]
    /** The open-source features switched off: at startup (`AppDeps.disabledFeatures`) or since, by an extension. */
    disabledFeatures: ReadonlySet<OssFeature>
    /** The ones switched off at startup alone: nothing turns these back on while running. */
    startupDisabledFeatures: ReadonlySet<OssFeature>
    /** Who may come in, and the live settings: from the extensions, open where none sets them. */
    policy: AppPolicy
    /** The caller's role where the library item lives; null for a project item when they hold no project role. */
    libraryRole: WorkspaceRole | null
    /** Where the route's connection sits: its credentials are read by the handler that needs them. */
    connection: ConnectionPlace | undefined
    /** The Cloudflare OAuth client, when this deployment has one. */
    cloudflareOAuth: CloudflareOAuthRuntime | undefined
    requestId: string
    /** The caller's address, resolved once per request — the rate limiters' key. */
    clientIp: string | undefined
    apiKey: ApiKeyContext | null
    /** Set when the Assistant makes the call: for whom, and answering what. */
    assistant: AssistantCaller | undefined
    /** Whether an agent app's tool makes the call, in-process, for a request the MCP endpoint let in. */
    agentToolCall: boolean | undefined
    /** Reads an agent app's OAuth access token, where this deployment issues them. */
    oauthTokens: OAuthTokenVerifier | undefined
    /**
     * Set by the permission mapping a route carries once it has judged the
     * key; the catch-all registered after every mapping refuses a key whose
     * request none marked, so a route is session-only until mapped.
     */
    keyPermissionChecked: boolean | undefined
    nodeRegistry: AppNodeRegistry
    remoteNodeRegistry: RemoteNodeRegistry | undefined
    appName: string | undefined
    /** Which ways in the instance turns on, for Your account (B10). */
    accountProviders: AccountProviders | undefined
    /** Makes what a new person nobody invited starts in. */
    makeFirstPlace: MakeFirstPlace
    deployer: WranglerDeployer | undefined
    testSessionRunner: TestSessionRunner | undefined
    testSessionLimits: TestSessionLimits
    /** The node limit where no extension sets one (`WORKFLOW_NODE_LIMIT`, or the default). */
    defaultNodeLimit: number
    emails: AppEmails | undefined
    /** The fetch for a deployment's own URL (the entry's; it refuses private addresses). */
    publicFetch: typeof fetch | undefined
    /** The organization's alerts: its channels, and how they are sent to. */
    alerts: Alerts
    /** Tells an organization's channels of something, its first try after the response. */
    raiseAlert: RaiseAlert
    /** Where a deploy reports its runs; undefined when deploys of this install report nothing. */
    runReports: RunReports | undefined
    runInBackground: RunInBackground
    /** Whether a run stream's request would still be let in (set on its route alone). */
    stillAllowed: () => Promise<boolean>
    /** Where uploaded photos' and logos' bytes live, as the entry point chose. */
    imageStore: ImageStore
    /** The caller's invitation-email budget (set on the invitation routes). */
    emailBudget: EmailBudget | undefined
  }
}

/**
 * A feature an entry point plugs into the app without the app knowing it.
 * Its routes mount under `/api/ext/<id>`, behind the same rate limit,
 * authentication and cross-origin write check as the core routes. They are
 * session-only: an access key is refused there, as on any route no key
 * permission maps. No scope middleware runs: a route that needs the caller's
 * organization, project or workspace adds `requireOrganization` /
 * `requireProject` / `requireWorkspace` (and the `require*Can` role gates)
 * itself, all exported by this package; without them a route knows only
 * `userId` and must scope every query by it, in the SQL. The cross-origin write check, like
 * the core's, passes GET, HEAD and OPTIONS: a handler that writes must be
 * POST, PUT, PATCH or DELETE, never GET or `all`.
 */
export interface AppExtension {
  /** Stable id, listed in `GET /api/instance`'s `features`: lowercase letters, digits and dashes. */
  id: string
  /** Registers the extension's routes on a router mounted at `/api/ext/<id>`. */
  routes?: (router: Hono<AppEnv>) => void
  /**
   * Workflow providers this extension adds, by provider id (lowercase letters,
   * digits and dashes, starting with a letter). They are listed by
   * `GET /api/providers` and resolved like the built-in ones; an id that is
   * built in or added by another extension is refused at startup.
   */
  providers?: Readonly<Record<string, ProviderFactory>>
  /**
   * The ids in `providers` a user may connect their own account to. The rest
   * are operated by the instance: creating or editing a connection for one is
   * refused as an unsupported provider.
   */
  connectableProviders?: readonly string[]
  /**
   * Every Call Workflow and Call Function node must name a workflow or
   * function of this instance: a name that is none (a Worker deployed some
   * other way) is treated as one it cannot reach. A project with an account
   * of a connectable provider is left out: it may call what it deployed there.
   */
  strictCallTargets?: boolean
  /** Called as the app's own records are created; see {@link ExtensionHooks}. */
  hooks?: ExtensionHooks
  /**
   * Nodes this extension adds to the instance's registry: listed in the
   * palette, validated and generated like the built-in ones. A node's
   * `providers` name where it can deploy, and its templates are keyed by the
   * provider that generates them. An id that is built in or added by another
   * extension is refused at startup.
   */
  nodes?: readonly ExtensionNode[]
  /**
   * Who may sign up, sign in and create organizations, and what they must do
   * first. At most one extension sets it; the entry passes the same policy
   * to `createAuth`.
   */
  access?: AccessPolicy
  /**
   * A proof asked before an email-link or provider sign-in starts. At most
   * one extension sets it; the entry passes the same one to `createAuth`.
   */
  signInChallenge?: SignInChallenge
  /**
   * What's new notes about the extension, beside the app's own: an app
   * without the extension never has them. Ids are never reused or renamed.
   */
  releaseNotes?: readonly ReleaseNote[]
  /**
   * Alerts for channels shared by every organization, beside each one's own.
   * The entry passes them to `createAlerts` as its `stores`.
   */
  alertStore?: AlertStore
  /** What the extension changes while the app runs; see {@link ExtensionSettings}. */
  settings?: ExtensionSettings
}

/**
 * What an extension is told as it happens, after the row exists. Each is
 * awaited before the request that caused it is answered, and gets the app's
 * database. A hook that throws is logged and changes nothing: the
 * organization or project stays created, so a hook must be safe to run again
 * for the same id.
 */
export interface ExtensionHooks {
  organizationCreated?: (event: {
    db: DatabaseAdapter
    organizationId: string
    /** Who created it: its first owner. */
    userId: string
  }) => Promise<void>
  projectCreated?: (event: {
    db: DatabaseAdapter
    organizationId: string
    projectId: string
    userId: string
  }) => Promise<void>
  /**
   * A key, or one of its scopes, was revoked, or what it may do, its expiry or
   * its secret changed: whatever remembers what the key may do should forget it. Keys the revoked one created stop working with
   * it and are not named here.
   */
  apiKeyRevoked?: (event: {
    db: DatabaseAdapter
    organizationId: string
    keyId: string
    /** The stored hash of the key, as `Authorization: Bearer` values are matched: the old one, when the secret changed. */
    keyHash: string
  }) => Promise<void>
}

/**
 * What a wrapping workspace's extensions package exports from its `./api`
 * entry as its default: the features it plugs in, the open-source ones it
 * switches off, and where Cloudflare OAuth returns to when it hides the
 * Connections pages.
 */
export interface ExtensionsPackage {
  extensions: readonly AppExtension[]
  disabled?: readonly OssFeature[]
  /** A web path template with `{org}` (and `{project}`): `/{org}/integrations`. */
  oauthReturnPath?: string
  /** Who the entry lets in: sessions, access keys, or both (the default). */
  acceptedAuth?: 'both' | 'sessions' | 'keys'
  /** Where other systems run a workflow, when not this API's own `/api/run`. */
  publicRunUrl?: string
  /** The only database the app runs on: `'postgres'` refuses to start without `DATABASE_URL`. */
  database?: 'postgres'
  /**
   * What runs test sessions on a Worker entry, in place of the container
   * runner. Built with no bindings, as a provider is. The Node entries keep
   * `wrangler dev` on the host whatever is set here.
   */
  testSessionRunner?: TestSessionRunner
  /** Makes what a new person nobody invited starts in, in place of an organization with a project. */
  makeFirstPlace?: MakeFirstPlace
  /**
   * Replaces parts of the Assistant: its instructions (`assistantInstructions`
   * with this edition's own lines), limits, tools, providers or model client.
   */
  assistant?: AssistantOptions
  /** What agent apps are offered: tools, words, and lines on where this edition differs. */
  agentApps?: McpOffer
}

/** Keeps work going past the response it began in (a Worker's `waitUntil`); on Node nothing cuts it off. */
export type RunInBackground = (work: Promise<unknown>) => void
