import type { ComponentType } from 'react'
import type { AccountProviders, OssFeature } from '@awaitstep/ir'
import type { LucideIcon } from 'lucide-react'
import type { OrgRole } from '../types/dashboard/session'
import type { WorkspaceRole } from '../types/dashboard/workspaces'

/**
 * Where an extension's page is framed: in a workspace, with the workspace
 * panel beside it; in Org Settings, as one of its tabs; or at org level,
 * as a rail destination of its own (`rail.primary`).
 */
export type ExtensionPageScope = 'workspace' | 'org-settings' | 'org'

/** The ids the API scopes requests by (`organizationId`, `projectId`, `workspaceId` params). */
export interface ExtensionScopeIds {
  organizationId: string
  /** Present on a workspace page and in the editors. */
  projectId?: string
  workspaceId?: string
}

/** The scope an extension page is opened in: its URL's slugs and the ids behind them. */
export interface ExtensionPageProps {
  org: string
  /** Present on a workspace page. */
  project?: string
  workspace?: string
  ids: ExtensionScopeIds
  /**
   * The viewer's effective role where the page is: the org's on an org page
   * (Integrations included) or a settings tab, the workspace's on a workspace page. For showing or hiding controls;
   * the extension's API routes still check access themselves.
   */
  viewerRole: OrgRole | WorkspaceRole
  /**
   * What follows the page's own path in the URL, for a `nested` page; `''`
   * otherwise. It comes from the URL: treat it as untrusted input.
   */
  subpath: string
}

/**
 * A page of the extension's own, at `/<org>/ext/<id>/<path>`,
 * `/<org>/settings/ext/<id>/<path>` or
 * `/<org>/<project>/<workspace>/ext/<id>/<path>`. It renders inside the
 * dashboard frame, behind its scope check.
 */
export interface ExtensionPage {
  scope: ExtensionPageScope
  /** Below `ext/<id>/`; `''` is the extension's first page. Leading and trailing slashes are ignored. */
  path: string
  /**
   * Also answers the URLs below `path` (`history/r_1` for `history`), handing
   * the rest over as `subpath`. A page whose path matches exactly wins.
   */
  nested?: boolean
  /** The breadcrumb and document title. */
  title: string
  component: ComponentType<ExtensionPageProps>
}

/** A link to one of the extension's pages, in a nav list or a tab row. */
export interface ExtensionLink {
  /** The page's `path`. */
  path: string
  label: string
}

export interface ExtensionNavLink extends ExtensionLink {
  icon: LucideIcon
}

/**
 * A link in the side menu's bottom row: an outside URL (`external`) or an app
 * path. The menu never marks it as the current page; a link to an
 * extension's own org page belongs in `rail.primary`.
 */
export interface ExtensionRailLink {
  /** An `https:` URL with `external`, else an app path (`/…`). Any other href is not drawn. */
  href: string
  label: string
  icon: LucideIcon
  /** Opens in a new tab, as Docs does. */
  external?: boolean
}

/** What a rail panel's component is handed. */
export interface ExtensionPanelProps {
  org: string
  /** Closes the panel: back to the page under it. */
  onClose: () => void
}

/**
 * An icon in the side menu's bottom row that opens a panel over the current page,
 * as Inbox does: `?open=<id>`. The dashboard draws the panel's frame (title,
 * close button); `component` is its body.
 */
export interface ExtensionPanel {
  /**
   * The `?open=` value: lowercase letters, digits and inner dashes. Unique
   * across the installed extensions and never a built-in overlay's
   * (`inbox`, `whats-new`, `marketplace`).
   */
  id: string
  label: string
  icon: LucideIcon
  component: ComponentType<ExtensionPanelProps>
}

/** What an editor's top bar, or a workflow's Overview, hands its extension controls. */
export interface EditorSlotProps {
  workflowId: string
  org: string
  project: string
  workspace: string
  ids: Required<ExtensionScopeIds>
  /** The viewer may change this workflow right now (role, and not an older version). */
  canEdit: boolean
  /** Whether it is a workflow or a function, where the page knows (the Overview does). */
  kind?: 'workflow' | 'script'
}

/**
 * What a node field's control is handed: the field's value and where the
 * editor is open, so it can offer what that workspace reaches.
 */
export interface NodeFieldControlProps {
  /** For the one element the field's label names. */
  id: string
  value: unknown
  onChange: (value: unknown) => void
  readOnly: boolean
  org: string
  project: string
  workspace: string
  ids: Required<ExtensionScopeIds>
}

/**
 * A page of your account, at `/ext/<id>/<path>`: framed like Profile and
 * Sessions, by your current organization's rail when you have one.
 */
export interface AccountExtensionPage {
  /** Below `ext/<id>/`; `''` is the extension's first page. */
  path: string
  /** The breadcrumb and document title. */
  title: string
  component: ComponentType
}

/** A value as JSON carries it: what crosses from the server's loader to the page. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

/**
 * What an extension's API side says about the person signed in, read once
 * per page load by its `session` hook. The dashboard reads the fields it
 * knows; `data` is the extension's own, for its components
 * (`useExtensionSession`).
 */
export interface ExtensionSession {
  /** They must add an authenticator app or a passkey before anything else. */
  secondStepRequired?: boolean
  /** False hides the dashboard's Create organization actions (the API refuses too). */
  mayCreateOrg?: boolean
  /** The extension's `welcome.setup` screen is still to do for them. */
  setupNeeded?: boolean
  data?: JsonValue
}

/** What a `session` hook is handed. */
export interface ExtensionSessionContext {
  /** The app's API, with the request's cookie where it runs on the server. */
  fetch: (path: string, init?: RequestInit) => Promise<Response>
  headers: { cookie: string }
  /** What `GET /api/instance` said under `ext[<id>]`, or undefined. Untrusted shape. */
  info: unknown
  user: { twoFactorEnabled?: boolean | null }
}

/** A link in the account menu, to one of the extension's account pages. */
export interface ExtensionAccountLink {
  /** The account page's `path`. */
  path: string
  label: string
  icon: LucideIcon
  /** Shown only when this says so, from the extension's own session; always without it. */
  shown?: (session: ExtensionSession | undefined) => boolean
}

/** What the `welcome.setup` screen is handed. */
export interface WelcomeSetupProps {
  /** Where the person was heading before the welcome screens. */
  next: string | undefined
}

/**
 * What the sign-in page's challenge is handed. The page mounts it anew for
 * every answer it needs (an answer works once), and unmounts it when done.
 */
export interface SignInChallengeProps {
  /** The answer once there is one; null when it ran out or could not be had. */
  onToken: (token: string | null) => void
}

/**
 * Outside origins an extensions package's pages load from, added to every
 * dashboard page's Content-Security-Policy: `https://host` origins only.
 * Exported from the package's `./web` entry as `contentSecurity`.
 */
export interface ExtensionContentSecurity {
  /** Origins scripts may load from (`script-src`). */
  scripts?: readonly string[]
  /** Origins that may be framed (`frame-src`). */
  frames?: readonly string[]
}

/** The places in the dashboard an extension can add to. */
export interface WebExtensionSlots {
  /** The account menu, after your account's own pages. */
  'account.menu'?: ExtensionAccountLink[]
  /**
   * A first-run screen of /welcome, after the account's own steps, shown
   * while the extension's session says `setupNeeded`. The first enabled one wins.
   */
  'welcome.setup'?: ComponentType<WelcomeSetupProps>
  /**
   * The sign-in page's words for a refusal the API redirected with
   * (`?error=<code>`), by code: an extension's access policy's own reasons.
   */
  'auth.refusals'?: Readonly<Record<string, string>>
  /**
   * The sign-in page's challenge (a CAPTCHA, say), drawn under the email
   * form: the email-link and provider buttons wait for its answer, which the
   * page sends in the `x-sign-in-challenge` header for the API extension's
   * `signInChallenge` to check. A passkey never waits. The first enabled one wins.
   */
  'auth.challenge'?: ComponentType<SignInChallengeProps>
  /** Above the audit log's list: a notice of the extension's own (recording off, say). */
  'audit.notice'?: ComponentType
  /**
   * Above the dashboard's page content, in the frame's main column: a notice
   * of the extension's own (an install with no owner yet, say).
   */
  'app.notice'?: ComponentType
  /** Above an organization's home page alone. */
  'home.notice'?: ComponentType

  /** Workspace side panel, after the built-in pages: links to `workspace` pages. */
  'workspace.nav'?: ExtensionNavLink[]
  /** The organization's menu, before Settings: links to `org` pages. */
  'rail.primary'?: ExtensionNavLink[]
  /** Icons in the menu's bottom row, after Inbox, named by their tooltips: at every level. */
  'rail.secondary'?: ExtensionRailLink[]
  /** Icons in the same row, after the `rail.secondary` links: entries that open a panel. */
  'rail.panels'?: ExtensionPanel[]
  /** Org Settings tabs, after the built-in ones: links to `org-settings` pages. */
  'org.settings.tabs'?: ExtensionLink[]
  /**
   * The body of the org's Integrations page (`/{org}/integrations`), where
   * Cloudflare accounts are connected on Cloud. With it, the organization's menu lists
   * Integrations before Settings and the Settings account pickers link there
   * in place of Connections; the first enabled extension's wins. Without it
   * the page is not found.
   */
  'org.integrations'?: ComponentType<ExtensionPageProps>
  /** The canvas editor's top bar, left of Save. It owns whatever it opens. */
  'canvas.toolbar'?: ComponentType<EditorSlotProps>
  /** The Code editor's top bar, left of Save. It owns whatever it opens. */
  'ide.toolbar'?: ComponentType<EditorSlotProps>
  /** A workflow's or function's Overview, below the Versions and Recent runs cards. */
  'workflow.overview'?: ComponentType<EditorSlotProps>
  /**
   * Controls for node fields, by the name a field's `control` asks for: drawn
   * in place of the field's own input wherever a node is configured in a
   * workspace's editor. The first enabled extension with the name wins.
   */
  'node.controls'?: Readonly<Record<string, ComponentType<NodeFieldControlProps>>>
}

export type SlotName = keyof WebExtensionSlots

/** What a nav item or tab of an extension page is marked active by: `ext:<id>/<path>`. */
export type ExtensionPageKey = `ext:${string}`

/**
 * A feature plugged into the dashboard from outside this repository. It shows
 * only when the API instance lists its `id` in `GET /api/instance` → `features`.
 */
export interface WebExtension {
  /** The same id as the API extension: lowercase letters, digits and inner dashes, at most 64. */
  id: string
  slots?: WebExtensionSlots
  pages?: ExtensionPage[]
  /** Pages of your account, at `/ext/<id>/<path>`. */
  accountPages?: AccountExtensionPage[]
  /** Reads what the extension says about the person signed in, once per page load. Never throws. */
  session?: (context: ExtensionSessionContext) => Promise<ExtensionSession>
  /**
   * What the signed-out sign-in page says, from `ext[<id>]` of `GET /api/instance`
   * (untrusted shape): `inviteOnly` asks for an invitation first.
   */
  signIn?: (info: unknown) => { inviteOnly?: boolean }
}

/** What `GET /api/instance` says this instance turns on and off. */
export interface InstanceInfo {
  /** Ids of the extensions it plugs in. */
  features: string[]
  /** The open-source features it switches off. */
  disabled: OssFeature[]
  /** Where other systems run a workflow, when not the API's own `/api/run`. */
  runUrl?: string
  /** The node registry chosen while running, over the configured one. */
  registryUrl?: string
  /** Each extension's own facts, by id, as it stated them: untrusted shape, its own to read. */
  ext: Readonly<Record<string, JsonValue>>
  /** The ways in the sign-in page offers, as the API's auth setup registered them. */
  signInMethods?: AccountProviders
  /** Call nodes name only what AwaitStep deployed: no Cloudflare side to switch to. */
  strictCalls?: boolean
}

/**
 * What an extensions package may state instead of the API's answer: the same
 * shape as the response. A package that states it means the dashboard never
 * calls `GET /api/instance` (#252), so it states the sign-in methods too: the
 * sign-in page can't do without them, and must not ask.
 */
export type StatedInstance = Partial<Omit<InstanceInfo, 'disabled' | 'signInMethods'>> & {
  disabled?: readonly string[]
  signInMethods: AccountProviders
}
