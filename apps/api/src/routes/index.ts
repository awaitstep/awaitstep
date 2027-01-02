import { Hono, type Context } from 'hono'
import type { KeyAction, KeyResource } from '@awaitstep/ir'
import { createMiddleware } from 'hono/factory'
import type { AppEnv, AppExtension } from '../types.js'
import { mountExtensions } from '../lib/extensions.js'
import type { Auth } from '../auth/config.js'
import { zValidator } from '../lib/validation.js'
import { paginationQuerySchema } from '../lib/pagination.js'
import {
  apiKeyLevel,
  createAuthMiddleware,
  requireSessionAuth,
  type AcceptedAuth,
} from '../middleware/auth.js'
import {
  requireKeyMapped,
  requireKeyPermission,
  type KeyCell,
} from '../middleware/key-permissions.js'
import {
  requireProject,
  requireProjectParam,
  requireOrganization,
  requireWorkspace,
  resolveOptionalOrganization,
} from '../middleware/project.js'
import { createRateLimiter } from '../middleware/rate-limit.js'
import { rateLimitKey } from '../lib/client-ip.js'
import { createEmailBudget } from '../lib/email-budget.js'
import type { SharedLimit } from '../lib/shared-limit.js'
import {
  requireOrgCan,
  requireProjectCan,
  requireWorkspaceCan,
  requireWorkspaceCanWrite,
} from '../middleware/access.js'
import {
  requireConnectionAccess,
  requireKeyWorkflowAccess,
  requireWorkflowAccess,
  resolveWorkflowScope,
} from '../middleware/ownership.js'
import { requireLevelCan } from '../middleware/level.js'
import {
  requireLibraryCreate,
  requireLibraryItemAccess,
  requireLibraryWrite,
} from '../middleware/library.js'
import { workflows } from './workflows.js'
import { library } from './library.js'
import { libraryFiles } from './library-files.js'
import { libraryTree } from './library-tree.js'
import { libraryVersions } from './library-versions.js'
import { providers } from './providers.js'
import { versions } from './versions.js'
import { source } from './source.js'
import { projectFiles } from './project-files.js'
import { workflowCustomNodes } from './workflow-custom-nodes.js'
import { createConnectionRoutes } from './connections.js'
import {
  createCloudflareOAuthRoutes,
  createCloudflareOAuthStatusRoutes,
} from './cloudflare-oauth.js'
import type { CloudflareOAuthRuntime } from '../lib/cloudflare-oauth-config.js'
import { projectConnectionRoutes } from './project-connections.js'
import { audit } from './audit.js'
import { notifications } from './notifications.js'
import { rail } from './rail.js'
import { releases } from './releases.js'
import { keyReach } from './key-reach.js'
import { deploy } from './deploy.js'
import { createAssistantRoutes } from './assistant.js'
import { createAssistantSettingsRoutes } from './assistant-settings.js'
import { createAssistantProviderRoutes } from './assistant-providers.js'
import type { AssistantRuntime } from '../assistant/runtime.js'
import { requireFeature } from '../lib/feature-switches.js'
import { functionCall } from './function-call.js'
import { externalRun } from './external-run.js'
import { itemDeploy } from './item-deploy.js'
import { orgKeyPages, projectKeyPages, workspaceKeyPages } from './key-pages.js'
import { orgAccountPages, projectAccountPages, workspaceAccountPages } from './account-pages.js'
import { orgMemberPages, projectMemberPages, workspaceMemberPages } from './member-pages.js'
import { orgPages } from './org-pages.js'
import {
  createNotificationChannelRoutes,
  CHANNEL_TESTS,
  CONFIRMED_CHANNEL_WRITES,
  confirmTypedTest,
  createNotificationPages,
  createNotificationRuleRoutes,
} from './notification-channels.js'
import { orgMarketplacePages } from './marketplace-pages.js'
import { projectPages, workspacePages } from './place-pages.js'
import { itemNodes } from './item-nodes.js'
import { runPage } from './run-page.js'
import { itemPage } from './item-page.js'
import { nameSwitch } from './name-switch.js'
import { runs } from './runs.js'
import { apiKeys } from './api-keys.js'
import { keyChanges } from './key-changes.js'
import { envVars } from './env-vars.js'
import { projects } from './projects.js'
import { nodeCatalog, nodes } from './nodes.js'
import { marketplace } from './marketplace.js'
import { localDevRoutes } from './local-dev.js'
import { createInProcessLocalDevHost, type LocalDevHost } from '../lib/local-dev-host.js'
import { testDatabases } from './test-databases.js'
import { testSessions, workflowTestSessions } from './test-sessions.js'
import { workspaces } from './workspaces.js'
import { scope } from './scope.js'
import { members, workspaceMembers } from './members.js'
import { invitations, myInvitations } from './invitations.js'
import { projectPeople, workspaceInvitations } from './place-people.js'
import { accessRequests, workspaceAccessRequests } from './access-requests.js'
import { runsQuerySchema, workspaceRunFilter } from './runs-query.js'
import { account } from './account.js'
import { connectedApps } from './connected-apps.js'
import { runStreamAccess } from '../middleware/stream-access.js'
import { requireSecondStepSetup } from '../middleware/second-step-setup.js'
import { createAccountConfirm } from './account-confirm.js'
import {
  requireConfirmed,
  requireConfirmedEachTime,
  requireConfirmedOrNewSignIn,
} from '../middleware/confirm.js'
import { orgLogo } from './org-logo.js'
import { runPageRecord, workspaceRunPageRecord } from '../lib/run-records.js'
import { deploymentPageRecord } from '../lib/list-records.js'

/** Every path a workflow item is addressed by: its access is read on each. */
const WORKFLOW_ITEM_PATHS = [
  '/workflows/:id',
  '/workflows/:id/full',
  '/workflows/:id/graph',
  '/workflows/:id/summary',
  '/workflows/:workflowId/page/*',
  '/workflows/:id/share',
  '/workflows/:workflowId/versions/*',
  '/workflows/:workflowId/source/*',
  '/workflows/:workflowId/project/*',
  '/workflows/:workflowId/files/*',
  '/workflows/:workflowId/custom-nodes',
  '/workflows/:workflowId/custom-nodes/*',
  '/workflows/:workflowId/deploy',
  '/workflows/:workflowId/deploy-config/*',
  '/workflows/:workflowId/deploy-connections',
  // The preview reads the workflow's kind, its settings and its version's
  // schedules: a hidden workflow — another workspace's, for a workspace key —
  // is not found here as everywhere else.
  '/workflows/:workflowId/deploy-config-preview',
  '/workflows/:workflowId/deploy-stream',
  '/workflows/:workflowId/trigger',
  '/workflows/:workflowId/call',
  '/workflows/:workflowId/takedown',
  '/workflows/:workflowId/runs/*',
  '/workflows/:workflowId/deployments',
  '/workflows/:workflowId/deployments/:deploymentId/cancel',
  '/workflows/:workflowId/test-sessions',
  '/workflows/:workflowId/test-databases/:binding',
] as const

export function createRouter(
  auth: Auth,
  options?: {
    enableLocalDev?: boolean
    /** Where the local-dev session runs; this process when absent. */
    localDevHost?: LocalDevHost
    /** Invitation emails counted for every copy of the app; absent, each counts on its own. */
    inviteEmails?: SharedLimit
    /** Absent, no Cloudflare OAuth routes exist (a deployment with none configured). */
    cloudflareOAuth?: CloudflareOAuthRuntime
    /** The web app's origin, for the OAuth callback to send the browser back. */
    webUrl?: string
    /** The page below `webUrl` the OAuth callback lands on; Connections by default. */
    oauthReturnPath?: string
    /** Mounted under `/ext/<id>`, behind every middleware above the core routes. */
    extensions?: readonly AppExtension[]
    /** Who the entry lets in; both by default. */
    acceptedAuth?: AcceptedAuth
    /** Absent, no Assistant routes exist. */
    assistant?: {
      runtime: AssistantRuntime
      fetchApp: (c: Context<AppEnv>, request: Request) => Promise<Response>
    }
  },
) {
  const router = new Hono<AppEnv>()

  // Global rate limit — 200 requests per minute per IP. What the Assistant
  // calls for a person counts as theirs, not against everyone at their address.
  router.use(
    '*',
    createRateLimiter({
      windowMs: 60_000,
      max: 200,
      keyGenerator: (c) => {
        const caller = c.get('assistant')
        return caller ? `assistant:${caller.userId}` : rateLimitKey(c.get('clientIp'))
      },
    }),
  )

  // Auth — all API routes require authentication
  router.use('*', createAuthMiddleware(auth, options?.acceptedAuth))

  // An access policy that requires a second step asks for one before anything else.
  router.use('*', requireSecondStepSetup)

  // A `/x/*` pattern also matches `/x` itself in Hono, so one registration
  // covers a collection and everything under it. Registering both ran each
  // middleware — and its membership or ownership query — twice per request.

  // Organization context — required for org-scoped routes
  router.use('/connections/*', requireOrganization)
  // Variables are addressed at their level (B4): a query naming a project or
  // a workspace, or a project key's pin, is a project address with that
  // level's one scope read; otherwise the organization's.
  router.use('/env-vars/*', async (c, next) =>
    ['project', 'projectId', 'workspace', 'workspaceId'].some((param) => c.req.query(param)) ||
    apiKeyLevel(c) === 'project' ||
    apiKeyLevel(c) === 'workspace'
      ? requireProject(c, next)
      : requireOrganization(c, next),
  )
  router.use('/projects', requireOrganization)
  router.use('/marketplace/*', requireOrganization)
  router.use('/resources/*', requireSessionAuth)
  router.use('/resources/*', requireOrganization)
  router.use('/audit-events', requireOrganization)
  // A project item carries its own organization; the read also brings the
  // caller's roles. `/x/*` matches `/x` too, so one registration covers both.
  router.use('/projects/:id/*', requireProjectParam)

  // People, invitations and requests answer for a person: session only —
  // except the two people lists, which a key holding `members:read` may
  // read: an organization key the organization's (`/members?org=`), a
  // project key its project's (`/members` reads the project's with
  // `&project=` or a project key's pin, else the org's); a workspace key
  // holds no `members` cell and is refused.
  router.use('/members/:userId/*', requireSessionAuth)
  router.use('/members', async (c, next) =>
    c.req.query('project') ||
    c.req.query('projectId') ||
    apiKeyLevel(c) === 'project' ||
    apiKeyLevel(c) === 'workspace'
      ? requireProject(c, next)
      : requireOrganization(c, next),
  )
  router.use('/members/:userId/*', requireOrganization)
  router.use('/invitations/*', requireSessionAuth)
  router.use('/invitations', requireOrganization)
  router.post('/invitations/:id/resend', requireOrganization)
  router.delete('/invitations/:id', requireOrganization)
  router.use('/me/*', requireSessionAuth)
  // The Inbox and What's new are a person's (B8): no key reads or marks them.
  router.use('/notifications/*', requireSessionAuth)
  router.use('/notifications/*', requireOrganization)
  // Where an organization's alerts go: credentials that no key reads or changes.
  router.use('/notification-channels/*', requireSessionAuth)
  router.use('/notification-channels/*', requireOrganization)
  router.use('/notification-rules/*', requireSessionAuth)
  router.use('/notification-rules/*', requireOrganization)
  // The Assistant answers a person; its own calls come in as a key would and
  // are refused here, so it can never press its own buttons.
  router.use('/assistant/*', requireSessionAuth)
  router.use('/assistant/*', requireFeature('assistant'))
  router.use('/assistant/*', async (c, next) =>
    c.req.path.endsWith('/assistant/messages') || c.req.path.endsWith('/assistant/mentions')
      ? requireProject(c, next)
      : requireOrganization(c, next),
  )
  // Its providers and their switch are the organization's, for its keys too.
  router.use('/assistant-providers/*', requireFeature('assistant'))
  router.use('/assistant-providers/*', requireOrganization)
  router.use('/releases/*', requireSessionAuth)
  router.use('/rail', requireSessionAuth)
  router.use('/access-requests/*', requireSessionAuth)
  router.post('/workspaces/:id/members', requireSessionAuth)
  router.post('/workspaces/:id/invitations', requireSessionAuth)
  router.post('/projects/:id/members', requireSessionAuth)
  router.post('/projects/:id/invitations', requireSessionAuth)
  router.patch('/workspaces/:id/members/:userId', requireSessionAuth)
  router.delete('/workspaces/:id/members/:userId', requireSessionAuth)
  router.use('/workspaces/:id/access-request', requireSessionAuth)
  router.use('/workspaces/:id/access-requests', requireSessionAuth)
  // access key management is a person's (D-B3-5): listing, minting and revoking
  // keys take a session, addressed at the level they manage — `?org=`,
  // `&project=`, `&workspace=` — with that level's one scope read. A
  // workspace named without its project is a project address with the
  // project missing (400), never the organization's keys.
  router.use('/api-keys/*', requireSessionAuth)
  router.use('/api-keys/*', async (c, next) =>
    ['project', 'projectId', 'workspace', 'workspaceId'].some((param) => c.req.query(param))
      ? requireProject(c, next)
      : requireOrganization(c, next),
  )
  // The node palette also loads before an organization is chosen: without
  // one it gets the public registry, with one the organization's installs —
  // membership checked either way, never an arbitrary id.
  router.use('/nodes/*', resolveOptionalOrganization)
  router.use('/node-catalog', resolveOptionalOrganization)

  // A workflow's own page: its sections' reads (`routes/item-page.ts`). A
  // person's alone, said before anything is read for a key that cannot use it.
  router.use('/workflows/:workflowId/page/*', requireSessionAuth)
  // A request for a workflow item reads the place it names and the workflow
  // in one statement; `requireProject` and `requireWorkflowAccess` below then
  // stand aside. Ahead of them, so nothing is read twice.
  for (const path of WORKFLOW_ITEM_PATHS) router.use(path, resolveWorkflowScope)
  // Project context — required for project-scoped routes (also sets organizationId)
  router.use('/workflows/*', requireProject)
  router.use('/deployments', requireProject)
  router.use('/runs', requireProject)
  router.use('/test-sessions/*', requireProject)
  // The collection is addressed by project; an item carries its own project.
  router.use('/workspaces', requireProject)
  router.use('/workspaces/:id/*', requireWorkspace)
  // The Library is addressed like workflows: the page and a new item by
  // project (and a workspace, when one is named); an item by its own id,
  // read with the caller's rows at its owner.
  router.use('/library/summary', requireProject)
  router.use('/library/tree', requireProject)
  router.use('/library/items', requireProject)
  router.use('/library/items/:id/*', requireLibraryItemAccess)

  // The dashboard's own reads answer for a person: session only.
  router.use('/providers', requireSessionAuth)
  router.use('/scope', requireSessionAuth)
  // A project's and a workspace's (`routes/place-pages.ts`).
  router.use('/projects/:id/page/*', requireSessionAuth)
  router.use('/workspaces/:id/page/*', requireSessionAuth)
  // An organization's own pages and their dialogs (`routes/org-pages.ts`).
  router.use('/org-page/*', requireSessionAuth)
  router.use('/org-page/*', requireOrganization)
  // The org list, and an org's logo (`/orgs/:orgId/logo`).
  router.use('/orgs/*', requireSessionAuth)
  // Your account (B10) is the person's alone: no key reads or changes it.
  router.use('/account/*', requireSessionAuth)

  // What each role may do, from the capability tables in @awaitstep/ir —
  // the same answer the dashboard's disabled buttons give. After the scope
  // middleware set the roles, before the scope and limiter checks, so a
  // refused caller spends no write budget. Workflow routes are gated below
  // the ownership read, which is what resolves their workspace role.
  router.patch('/projects/:id', requireProjectCan('manageSettings'))
  router.delete('/projects/:id', requireProjectCan('delete'))
  router.post('/projects/:id/move', requireProjectCan('move'))
  router.put('/projects/:id/lock', requireProjectCan('toggleLock'))
  router.post('/workspaces', requireProjectCan('createWorkspace'))
  router.patch('/workspaces/:id', requireWorkspaceCan('manageSettings'))
  router.delete('/workspaces/:id', requireWorkspaceCan('delete'))
  router.put('/workspaces/:id/lock', requireWorkspaceCan('toggleLock'))
  router.post('/workspaces/:id/move-workflows', requireWorkspaceCan('manageSettings'))
  router.post('/workspaces/:id/members', requireWorkspaceCan('manageMembers'))
  // Adding people from a project or workspace (21a, 21b): its admins, never
  // wider than that place; an email becomes an org Member invite with it.
  router.post('/workspaces/:id/invitations', requireWorkspaceCan('manageMembers'))
  router.post('/projects/:id/members', requireProjectCan('manageMembers'))
  router.post('/projects/:id/invitations', requireProjectCan('manageMembers'))
  // A project's accounts (23a): its admins and the org's owners and admins
  // (D-PC-3); anyone who can open the project reads them. Sharing a new one
  // with the whole organization is refused in the handler for anyone else.
  router.post('/projects/:id/connections', requireProjectCan('manageSettings'))
  router.post('/projects/:id/connections/new', requireProjectCan('manageSettings'))
  router.patch('/projects/:id/connections/:connectionId', requireProjectCan('manageSettings'))
  router.delete('/projects/:id/connections/:connectionId', requireProjectCan('manageSettings'))
  router.put('/projects/:id/default-connection', requireProjectCan('manageSettings'))
  router.put(
    '/projects/:id/workspaces/:workspaceId/connection',
    requireProjectCan('manageSettings'),
  )
  router.patch('/workspaces/:id/members/:userId', requireWorkspaceCan('manageMembers'))
  router.delete('/workspaces/:id/members/:userId', requireWorkspaceCan('manageMembers'))
  // Installed marketplace nodes are the organization's: its owners and admins
  // add, update and remove them; everyone reads them.
  router.post('/marketplace/install', requireOrgCan('manageSettings'))
  router.post('/marketplace/update', requireOrgCan('manageSettings'))
  router.post('/marketplace/uninstall', requireOrgCan('manageSettings'))
  // So are the Assistant's providers, which only they see.
  router.use('/assistant-providers/*', requireOrgCan('manageSettings'))
  router.get('/members/:userId/access', requireOrgCan('manageSettings'))
  router.put('/members/:userId/access', requireOrgCan('manageSettings'))
  router.delete('/members/:userId', requireOrgCan('manageSettings'))
  // Dialogs that write ask the same of who opens them.
  router.get('/org-page/people-options', requireOrgCan('manageSettings'))
  router.get('/org-page/invite-places', requireOrgCan('manageSettings'))
  router.get('/org-page/keys', requireOrgCan('manageSettings'))
  // Notification channels are set up, tested and read by owners and admins.
  router.get('/org-page/notification-channels/*', requireOrgCan('manageSettings'))
  router.get('/org-page/notification-rules/*', requireOrgCan('manageSettings'))
  router.use('/notification-channels/*', requireOrgCan('manageSettings'))
  router.use('/notification-rules/*', requireOrgCan('manageSettings'))
  // An invitation's id is its link: listed to those who may act on it.
  router.get('/org-page/invitations', requireOrgCan('manageSettings'))
  router.get('/org-page/project-slug', requireOrgCan('createProject'))
  router.post('/assistant/place-names', requireOrgCan('createProject'))
  // The dialogs that change accounts: for those who may.
  for (const dialog of ['account-options', 'default-account-options', 'addable-accounts']) {
    router.get(`/projects/:id/page/${dialog}`, requireProjectCan('manageSettings'))
  }
  router.get(
    '/projects/:id/page/accounts/:connectionId/removal',
    requireProjectCan('manageSettings'),
  )
  router.get('/projects/:id/page/add-people', requireProjectCan('manageMembers'))
  router.get('/projects/:id/page/new-workspace/people', requireProjectCan('createWorkspace'))
  router.get('/projects/:id/page/workspace-slug', requireProjectCan('createWorkspace'))
  router.get('/projects/:id/page/move-orgs', requireProjectCan('move'))
  router.get('/workspaces/:id/page/add-people', requireWorkspaceCan('manageMembers'))
  // The list carries each invitation's id, which is its link.
  router.get('/invitations', requireOrgCan('manageSettings'))
  router.post('/invitations', requireOrgCan('manageSettings'))
  router.post('/invitations/:id/resend', requireOrgCan('manageSettings'))
  router.delete('/invitations/:id', requireOrgCan('manageSettings'))
  // The audit log is the organization's owners' and admins' (D-P7-7); a key
  // reads it as its creator, who must still be one.
  router.get('/audit-events', requireOrgCan('manageSettings'))
  // Variables are set by whoever manages the addressed level (B4): org
  // owners and admins, project admins, workspace admins. A key acts with its
  // creator's standing here as everywhere.
  router.post('/env-vars', requireLevelCan('manageVariables'))
  router.patch('/env-vars/:id', requireLevelCan('manageVariables'))
  router.delete('/env-vars/:id', requireLevelCan('manageVariables'))
  // Library writes: an Editor where the item lives; a project item is read-only to its workspaces.
  router.post('/library/items', requireLibraryCreate)
  router.use('/library/items/:id/*', requireLibraryWrite)

  // Ownership — workflow routes
  for (const path of WORKFLOW_ITEM_PATHS) router.use(path, requireWorkflowAccess)
  // The API's own way to run (D-1): a project or workspace key, the workflow
  // found by its id alone; a person runs from the dashboard's routes.
  router.use('/run/:workflowId', requireKeyWorkflowAccess)

  // Workflow writes by the caller's role in the workflow's workspace: a
  // Viewer reads and runs; an Editor builds and deploys; keys act as their
  // creator. The ownership read above set the role.
  for (const path of [
    '/workflows/:id',
    '/workflows/:workflowId/versions',
    // `/versions/:versionId` also matches `/versions/commit`, which is an edit too.
    '/workflows/:workflowId/versions/:versionId',
    '/workflows/:workflowId/versions/:versionId/revert',
    '/workflows/:workflowId/files/*',
    '/workflows/:workflowId/project/convert-handlers',
    // A test runs the saved code with the workspace's secrets, and its logs show
    // what that code prints: Editors only, as local dev. A key also needs `run`.
    '/workflows/:workflowId/test-sessions',
    '/workflows/:workflowId/test-databases/:binding',
  ]) {
    router.use(path, requireWorkspaceCanWrite('edit'))
  }
  for (const path of [
    '/workflows/:workflowId/deploy',
    '/workflows/:workflowId/deploy-stream',
    '/workflows/:workflowId/deployments/:deploymentId/cancel',
    '/workflows/:workflowId/takedown',
    '/workflows/:workflowId/deploy-config/*',
  ]) {
    router.use(path, requireWorkspaceCanWrite('deploy'))
  }
  // Switching a workflow's names in code is an edit, and so are its offer and its list of changes.
  for (const path of [
    '/workflows/:workflowId/page/name-switch',
    '/workflows/:workflowId/page/name-switch/*',
  ]) {
    router.use(path, requireWorkspaceCan('edit'))
  }
  // Sharing is its own capability in the workflow's own workspace (B6).
  router.put('/workflows/:id/share', requireWorkspaceCan('share'))
  // Unshare's question is read by whoever may unshare, as each dialog's read is gated by its action.
  router.get('/workflows/:workflowId/page/unshare-impact', requireWorkspaceCan('share'))
  for (const path of [
    '/workflows/:workflowId/trigger',
    // Calling a function is running it, as a trigger runs a workflow.
    '/workflows/:workflowId/call',
    '/workflows/:workflowId/runs/:runId/pause',
    '/workflows/:workflowId/runs/:runId/resume',
    '/workflows/:workflowId/runs/:runId/terminate',
    '/workflows/:workflowId/runs/:runId/run-again',
    '/run/:workflowId',
  ]) {
    router.post(path, requireWorkspaceCan('run'))
  }
  // Asking whether a key may run it is held to what running it is.
  router.get('/run/:workflowId', requireWorkspaceCan('run'))

  // Connections are the organization's settings: changing them is an owner's
  // or admin's (D-B9-7); a key manages what its creator may.
  router.post('/connections', requireOrgCan('manageSettings'))
  router.patch('/connections/:id', requireOrgCan('manageSettings'))
  router.delete('/connections/:id', requireOrgCan('manageSettings'))

  // Ownership — connection routes (skip non-ID sub-routes)
  router.use('/connections/:id', async (c, next) => {
    const id = c.req.param('id')
    // `GET /connections/accounts` is the org's list; a write there still names no connection.
    if (id === 'verify-token' || (id === 'accounts' && c.req.method === 'GET')) return next()
    return requireConnectionAccess(c, next)
  })

  // What each route needs of an access key (B3): one cell of the catalog in
  // @awaitstep/ir, judged by requireKeyPermission; sessions pass. A route
  // with no mapping is closed to keys by the catch-all registered after the
  // last mapping (below the local-dev block). Reads of the organization's
  // connections, nodes and variables are open to project and workspace keys
  // through their own cells: they deploy with and resolve against them.
  const key = (
    resource: KeyResource,
    action: KeyAction,
    below?: Partial<Record<'project' | 'workspace', KeyCell>>,
  ) => requireKeyPermission(resource, action, below)
  const buildReads: KeyCell = ['workflows', 'read']
  const belowReads = { project: buildReads, workspace: buildReads }
  const variables = (action: KeyAction) => ({
    project: ['variables', action] as KeyCell,
    workspace: ['variables', action] as KeyCell,
  })

  // Organization level. Only routes that exist are mapped: a mapping with no
  // handler behind it would claim a route the API does not have (the sweep
  // in route-guards.test.ts checks).
  // A key's own reach, by name. It asks for the read a key that works with
  // workflows holds at its level; a key without it (run only, audit only) is refused.
  router.get('/key/reach', key('projects', 'read', belowReads))
  router.get('/projects', key('projects', 'read'))
  router.post('/projects', key('projects', 'write'))
  router.patch('/projects/:id', key('projects', 'write'))
  router.delete('/projects/:id', key('projects', 'delete'))
  router.post('/projects/:id/move', requireSessionAuth)
  // The deletion lock guards against a mistaken delete: a key that may
  // delete must not be able to lift it first (D-B5-3).
  router.put('/projects/:id/lock', requireSessionAuth)
  router.put('/workspaces/:id/lock', requireSessionAuth)
  // Everything under a project item is the project's (project keys are refused
  // there) and organization keys never touch workflows: the project's shared
  // library is a person's read. A workspace's "Shared with" list is a key's.
  router.get('/projects/:id/shared', requireSessionAuth)
  // A project's accounts: an organization key with the connections cells.
  router.get('/projects/:id/connections', key('connections', 'read'))
  router.get('/projects/:id/connections/available', key('connections', 'read'))
  router.get('/projects/:id/connections/summary', key('connections', 'read'))
  router.post('/projects/:id/connections', key('connections', 'write'))
  router.post('/projects/:id/connections/new', key('connections', 'write'))
  router.patch('/projects/:id/connections/:connectionId', key('connections', 'write'))
  router.delete('/projects/:id/connections/:connectionId', key('connections', 'delete'))
  router.put('/projects/:id/default-connection', key('connections', 'write'))
  router.put('/projects/:id/workspaces/:workspaceId/connection', key('connections', 'write'))
  router.get('/connections', key('connections', 'read', belowReads))
  // The organization's own accounts, read as the list is.
  router.get('/connections/accounts', key('connections', 'read', belowReads))
  // Asks Cloudflare whether a token is valid; writes nothing.
  router.post('/connections/verify-token', key('connections', 'read', belowReads))
  router.post('/connections', key('connections', 'write'))
  router.patch('/connections/:id', key('connections', 'write'))
  router.delete('/connections/:id', key('connections', 'delete'))
  router.get('/nodes/*', key('resources', 'read', belowReads))
  router.get('/node-catalog', key('resources', 'read', belowReads))
  router.get('/marketplace/*', key('resources', 'read', belowReads))
  router.post('/marketplace/install', key('resources', 'write'))
  router.post('/marketplace/update', key('resources', 'write'))
  router.post('/marketplace/uninstall', key('resources', 'delete'))
  router.get('/assistant-providers', key('resources', 'read'))
  router.patch('/assistant-providers/:id', key('resources', 'write'))
  router.get('/env-vars', key('resources', 'read', variables('read')))
  router.get('/env-vars/resolved', key('resources', 'read', variables('read')))
  router.post('/env-vars', key('resources', 'write', variables('write')))
  router.patch('/env-vars/:id', key('resources', 'write', variables('write')))
  router.delete('/env-vars/:id', key('resources', 'delete', variables('delete')))
  router.get('/members', key('members', 'read'))
  // Organization keys only: the audit log is no project's (B7).
  router.get('/audit-events', key('audit', 'read'))
  router.get('/workspaces/:id/members', key('members', 'read'))

  // Project level: workspaces (a workspace key holds no such cell)
  router.get('/workspaces', key('workspaces', 'read'))
  router.get('/workspaces/:id', key('workspaces', 'read'))
  router.post('/workspaces', key('workspaces', 'write'))
  router.patch('/workspaces/:id', key('workspaces', 'write'))
  router.post('/workspaces/:id/move-workflows', key('workspaces', 'write'))
  router.delete('/workspaces/:id', key('workspaces', 'delete'))
  router.get('/workspaces/:id/shared', key('workflows', 'read'))

  // Project and workspace level: the Library. Publishing and restoring are
  // writes; a check reads.
  for (const path of [
    '/library/summary',
    '/library/tree',
    '/library/items/:id',
    '/library/items/:id/project',
    '/library/items/:id/files/*',
    '/library/items/:id/versions',
    '/library/items/:id/versions/:version',
    '/library/items/:id/usages',
    '/library/items/:id/icon',
  ]) {
    router.get(path, key('library', 'read'))
  }
  router.post('/library/items/:id/check', key('library', 'read'))
  router.post('/library/items', key('library', 'write'))
  router.post('/library/items/:id/duplicate', key('library', 'write'))
  router.post('/library/items/:id/move', key('library', 'write'))
  router.patch('/library/items/:id', key('library', 'write'))
  router.put('/library/items/:id/files/*', key('library', 'write'))
  router.post('/library/items/:id/versions', key('library', 'write'))
  router.post('/library/items/:id/versions/:version/restore', key('library', 'write'))
  router.delete('/library/items/:id', key('library', 'delete'))
  router.delete('/library/items/:id/files/*', key('library', 'delete'))

  // Project and workspace level: workflows and runs
  for (const path of [
    '/workflows',
    '/workflows/:id',
    '/workflows/:id/full',
    '/workflows/:id/graph',
    '/workflows/:workflowId/summary',
    '/workflows/:workflowId/versions',
    '/workflows/:workflowId/versions/:versionId',
    '/workflows/:workflowId/project',
    '/workflows/:workflowId/project/convert-handlers',
    '/workflows/:workflowId/files/*',
    '/workflows/:workflowId/deploy-config/:connectionId',
    '/workflows/:workflowId/deploy-connections',
    '/workflows/:workflowId/test-sessions',
    '/test-sessions/:sessionId/stream',
    '/test-sessions/:sessionId/instances/:instanceId',
    '/test-sessions/:sessionId/logs',
  ]) {
    router.get(path, key('workflows', 'read'))
  }
  // A workflow's source, custom nodes and modules carry Library code: a key
  // needs to read both.
  for (const path of [
    '/workflows/:workflowId/source',
    '/workflows/:workflowId/custom-nodes',
    '/workflows/:workflowId/custom-nodes/templates',
    '/workflows/:workflowId/source/modules',
  ]) {
    router.get(path, key('workflows', 'read'), key('library', 'read'))
  }
  // Checks and previews: read-only by design, whatever their method.
  router.post('/workflows/:workflowId/source/check', key('workflows', 'read'))
  router.post('/workflows/:workflowId/deploy-config-preview', key('workflows', 'read'))
  router.post('/workflows', key('workflows', 'write'))
  router.patch('/workflows/:id', key('workflows', 'write'))
  router.put('/workflows/:id/share', key('workflows', 'write'))
  router.post('/workflows/:workflowId/versions', key('workflows', 'write'))
  router.post('/workflows/:workflowId/versions/commit', key('workflows', 'write'))
  router.patch('/workflows/:workflowId/versions/:versionId', key('workflows', 'write'))
  router.post('/workflows/:workflowId/versions/:versionId/revert', key('workflows', 'write'))
  router.put('/workflows/:workflowId/files/*', key('workflows', 'write'))
  router.post('/workflows/:workflowId/project/convert-handlers', key('workflows', 'write'))
  router.post('/workflows/:workflowId/test-sessions', key('workflows', 'run'))
  router.delete('/workflows/:id', key('workflows', 'delete'))
  router.delete('/workflows/:workflowId/versions/:versionId', key('workflows', 'delete'))
  router.delete('/workflows/:workflowId/files/*', key('workflows', 'delete'))
  router.put('/workflows/:workflowId/deploy-config/:connectionId', key('workflows', 'deploy'))
  router.post('/workflows/:workflowId/deploy', key('workflows', 'deploy'))
  router.post('/workflows/:workflowId/deploy-stream', key('workflows', 'deploy'))
  router.post('/workflows/:workflowId/deployments/:deploymentId/cancel', key('workflows', 'deploy'))
  router.post('/workflows/:workflowId/takedown', key('workflows', 'deploy'))
  // Triggering, calling and running again from the dashboard are a person's
  // (D-7): with no mapping, the catch-all refuses a key there. A key runs
  // through `POST /run/:workflowId`, which shares their implementation.
  router.post('/run/:workflowId', key('workflows', 'run'))
  router.get('/run/:workflowId', key('workflows', 'run'))
  router.post('/workflows/:workflowId/runs/:runId/pause', key('workflows', 'run'))
  router.post('/workflows/:workflowId/runs/:runId/resume', key('workflows', 'run'))
  router.post('/workflows/:workflowId/runs/:runId/terminate', key('workflows', 'run'))
  router.post('/test-sessions/:sessionId/trigger', key('workflows', 'run'))
  router.post('/test-sessions/:sessionId/instances/:instanceId/events', key('workflows', 'run'))
  router.post('/test-sessions/:sessionId/instances/:instanceId/terminate', key('workflows', 'run'))
  router.delete('/test-sessions/:sessionId', key('workflows', 'run'))
  router.post('/test-sessions/:sessionId/schedules', key('workflows', 'run'))
  router.delete('/test-sessions/:sessionId/schedules', key('workflows', 'run'))
  for (const path of [
    '/runs',
    '/deployments',
    '/workflows/:workflowId/runs',
    '/workflows/:workflowId/runs/:runId',
    '/workflows/:workflowId/runs/:runId/steps',
    '/workflows/:workflowId/runs/:runId/steps/:stepId',
    '/workflows/:workflowId/runs/:runId/params',
    '/workflows/:workflowId/runs/:runId/stream',
    '/workflows/:workflowId/deployments',
  ]) {
    router.get(path, key('runs', 'read'))
  }
  // A run's stream outlives its request's checks, so it carries them along.
  // `live` is the run page's: with no mapping, the catch-all refuses a key there.
  for (const path of ['stream', 'live']) {
    router.get(
      `/workflows/:workflowId/runs/:runId/${path}`,
      runStreamAccess(auth, options?.acceptedAuth),
    )
  }

  // Sensitive changes ask a person with an authenticator app or a passkey to
  // confirm first (`requireConfirmed`). After the scope and role checks
  // mounted above, so mostly only someone allowed to make the change is
  // asked (a route that checks the role in its handler, like `POST
  // /api-keys`, asks first); before the limits, so being asked spends none
  // of their budget.
  // Signing other sessions out asks too, except from a session that has just
  // signed in: the owner's way to throw one out while someone else holding it
  // has the codes locked.
  router.delete('/account/sessions', requireConfirmedOrNewSignIn)
  router.delete('/account/sessions/:id', requireConfirmedOrNewSignIn)
  router.post('/account/export', requireConfirmedEachTime)
  router.post('/api-keys', requireConfirmed)
  router.post('/api-keys/oauth-grant', requireConfirmed)
  router.patch('/api-keys/:id', requireConfirmed)
  router.post('/api-keys/:id/regenerate', requireConfirmed)
  router.delete('/api-keys/:id', requireConfirmed)
  router.delete('/api-keys/:id/scope', requireConfirmed)
  router.put('/members/:userId/access', requireConfirmed)
  router.delete('/members/:userId', requireConfirmed)
  router.patch('/workspaces/:id/members/:userId', requireConfirmed)
  router.delete('/workspaces/:id/members/:userId', requireConfirmed)
  // Letting someone in: invitations and members added directly.
  for (const path of [
    '/invitations',
    '/projects/:id/invitations',
    '/projects/:id/members',
    '/workspaces/:id/invitations',
    '/workspaces/:id/members',
  ]) {
    router.post(path, requireConfirmed)
  }
  // Credentials the workflows run with: provider connections and variables.
  router.post('/connections', requireConfirmed)
  router.patch('/connections/:id', requireConfirmed)
  router.delete('/connections/:id', requireConfirmed)
  router.post('/projects/:id/connections', requireConfirmed)
  router.post('/projects/:id/connections/new', requireConfirmed)
  router.patch('/projects/:id/connections/:connectionId', requireConfirmed)
  router.delete('/projects/:id/connections/:connectionId', requireConfirmed)
  for (const [method, path] of CONFIRMED_CHANNEL_WRITES) router.on(method, path, requireConfirmed)
  router.post('/notification-channels/:id/test', confirmTypedTest)
  router.post('/assistant/settings/models', requireConfirmed)
  router.on(['PUT', 'DELETE'], '/assistant/settings/models/:id', requireConfirmed)
  router.post('/env-vars', requireConfirmed)
  router.patch('/env-vars/:id', requireConfirmed)
  router.delete('/env-vars/:id', requireConfirmed)
  // Deleting a project or a workspace, with everything in it.
  router.delete('/projects/:id', requireConfirmed)
  router.delete('/workspaces/:id', requireConfirmed)

  // Stricter rate limits for sensitive endpoints (per user). Registered after
  // every scope and level check: a request those refuse must not spend its
  // owner's budget — a leaked read key hammering deploy would otherwise lock
  // the owner out of deploying for the window.
  const userKey = (c: { get: (key: 'userId') => string }): string => c.get('userId')
  const writeLimit = createRateLimiter({ windowMs: 60_000, max: 30, keyGenerator: userKey })
  const verifyLimit = createRateLimiter({ windowMs: 60_000, max: 10, keyGenerator: userKey })
  const deployLimit = createRateLimiter({ windowMs: 60_000, max: 10, keyGenerator: userKey })
  const apiKeyCreateLimit = createRateLimiter({ windowMs: 60_000, max: 5, keyGenerator: userKey })
  // Each test trigger starts a run on the session's worker: one a second is a
  // person clicking, anything faster is a script. Only a trigger that went
  // through counts, so a refused one (another workspace's key, a stopped
  // session) can't hold the owner's next one back.
  const testTriggerLimit = createRateLimiter({
    windowMs: 1000,
    max: 1,
    keyGenerator: userKey,
    skipFailedRequests: true,
  })
  // A client that can't hold the stream open polls one run: twice a second
  // covers an agent's waits with room to spare, and each read is a read of
  // the session's worker.
  const testReadLimit = createRateLimiter({ windowMs: 60_000, max: 120, keyGenerator: userKey })
  const marketplaceLimit = createRateLimiter({ windowMs: 60_000, max: 10, keyGenerator: userKey })
  const confirmLimit = createRateLimiter({ windowMs: 60_000, max: 10, keyGenerator: userKey })
  const exportLimit = createRateLimiter({ windowMs: 60 * 60_000, max: 10, keyGenerator: userKey })
  // Every upload stores bytes; clearing one deletes them.
  const imageLimit = createRateLimiter({ windowMs: 60_000, max: 10, keyGenerator: userKey })
  // Every invitation sends an email to whatever address it names: requests
  // are limited here, and the emails themselves are budgeted per person in
  // the route (one request may name twenty addresses).
  const inviteLimit = createRateLimiter({ windowMs: 60_000, max: 10, keyGenerator: userKey })
  const emailBudget = createEmailBudget(options?.inviteEmails)
  // One budget per person wherever an invite is sent from: the org, a project or a workspace.
  const withEmailBudget = createMiddleware<AppEnv>(async (c, next) => {
    c.set('emailBudget', emailBudget)
    await next()
  })
  router.use('/invitations/*', withEmailBudget)
  router.post('/projects/:id/invitations', withEmailBudget)
  router.post('/workspaces/:id/invitations', withEmailBudget)
  // An extension that mails people spends from the same budget.
  router.use('/ext/*', withEmailBudget)

  // Each try is one guess at a code; wrong ones also lock in the database.
  router.post('/account/confirm', confirmLimit)
  router.post('/account/onboarding/complete', writeLimit)
  router.post('/account/onboarding/organization', writeLimit)
  router.post('/account/orgs/:orgId/leave', writeLimit)
  router.delete('/account/sessions', writeLimit)
  router.delete('/account/sessions/:id', writeLimit)
  router.delete('/account/connected-apps', writeLimit)
  router.delete('/account/connected-apps/:id', writeLimit)
  router.post('/account/export', exportLimit)
  router.put('/account/photo', imageLimit)
  router.delete('/account/photo', imageLimit)
  router.put('/orgs/:orgId/logo', imageLimit)
  router.delete('/orgs/:orgId/logo', imageLimit)
  router.post('/projects', writeLimit)
  router.patch('/projects/:id', writeLimit)
  router.delete('/projects/:id', writeLimit)
  router.post('/projects/:id/move', writeLimit)
  router.put('/projects/:id/lock', writeLimit)
  router.put('/members/:userId/access', writeLimit)
  router.delete('/members/:userId', writeLimit)
  router.post('/workspaces/:id/members', writeLimit)
  router.patch('/workspaces/:id/members/:userId', writeLimit)
  router.delete('/workspaces/:id/members/:userId', writeLimit)
  router.post('/invitations', inviteLimit)
  router.post('/projects/:id/invitations', inviteLimit)
  router.post('/workspaces/:id/invitations', inviteLimit)
  router.post('/projects/:id/members', writeLimit)
  // Accepting tells the inviter too; the first-run screens accept several in a row.
  router.post('/invitations/:id/accept', writeLimit)
  router.post('/invitations/:id/resend', inviteLimit)
  router.post('/invitations/:id/ask-again', inviteLimit)
  // Each decline (again after an Undo) puts a fresh row in the inviter's Inbox.
  router.post('/invitations/:id/decline', inviteLimit)
  router.post('/invitations/:id/undo-decline', inviteLimit)
  router.post('/workspaces/:id/access-requests', writeLimit)
  router.post('/access-requests/:id/approve', writeLimit)
  router.post('/access-requests/:id/decline', writeLimit)
  router.post('/workspaces', writeLimit)
  router.patch('/workspaces/:id', writeLimit)
  router.delete('/workspaces/:id', writeLimit)
  router.put('/workspaces/:id/lock', writeLimit)
  router.post('/workspaces/:id/move-workflows', writeLimit)
  router.put('/workflows/:id/share', writeLimit)
  // A refused delete writes an audit row, like a project's or a workspace's.
  router.delete('/workflows/:id', writeLimit)
  router.post('/env-vars', writeLimit)
  router.patch('/env-vars/:id', writeLimit)
  router.delete('/env-vars/:id', writeLimit)
  router.use('/workflows/:workflowId/test-databases/:binding', writeLimit)
  router.use('/notification-channels/*', writeLimit)
  router.use('/notification-rules/*', writeLimit)
  // Each test calls an address someone typed: counted for the whole organization.
  const channelTestLimit = createRateLimiter({
    windowMs: 60_000,
    max: 10,
    keyGenerator: (c) => c.get('organizationId'),
  })
  router.on('POST', CHANNEL_TESTS, channelTestLimit)
  if (options?.assistant) {
    const { messagesPerMinute: max } = options.assistant.runtime.limits
    // Both ask the model: one budget.
    router.on(
      'POST',
      ['/assistant/messages', '/assistant/place-names'],
      createRateLimiter({ windowMs: 60_000, max, keyGenerator: userKey }),
    )
  }
  router.post('/assistant/settings/models', verifyLimit)
  router.on(['PUT', 'DELETE'], '/assistant/settings/models/:id', verifyLimit)
  router.put('/assistant/settings/off', writeLimit)
  router.put('/assistant/settings/models/:id/off', writeLimit)
  router.put('/assistant/undo/:id', writeLimit)
  router.post('/assistant/workflows/:id/proposal', writeLimit)
  router.post('/assistant/actions/:id/*', writeLimit)
  router.use('/connections/verify-token', verifyLimit)
  // Every create, and an edit that replaces the token, asks Cloudflare: the verify budget.
  router.post('/connections', verifyLimit)
  router.patch('/connections/:id', verifyLimit)
  router.delete('/connections/:id', writeLimit)
  // Connecting a new account, or a new token for one the project owns, asks Cloudflare.
  router.post('/projects/:id/connections/new', verifyLimit)
  router.patch('/projects/:id/connections/:connectionId', verifyLimit)
  router.post('/projects/:id/connections', writeLimit)
  router.delete('/projects/:id/connections/:connectionId', writeLimit)
  router.put('/projects/:id/default-connection', writeLimit)
  router.put('/projects/:id/workspaces/:workspaceId/connection', writeLimit)
  router.use('/workflows/:workflowId/deploy', deployLimit)
  router.use('/workflows/:workflowId/deploy-stream', deployLimit)
  router.use('/workflows/:workflowId/deployments/:deploymentId/cancel', writeLimit)
  router.use('/workflows/:workflowId/trigger', writeLimit)
  // A call can hold an outbound request open for 30 s: as many a minute as triggers.
  router.use('/workflows/:workflowId/call', writeLimit)
  // Running again starts a run or makes a call: the same limit.
  router.use('/workflows/:workflowId/runs/:runId/run-again', writeLimit)
  // Starting is the limited verb; asking whether a key may start (GET) starts nothing.
  router.post('/run/:workflowId', writeLimit)
  // Starting a session is the expensive verb; reading one is a poll, and
  // sharing the deploy limiter let polling spend the budget for deploys.
  router.post('/workflows/:workflowId/test-sessions', deployLimit)
  router.post('/test-sessions/:sessionId/trigger', testTriggerLimit)
  router.get('/test-sessions/:sessionId/instances/:instanceId', testReadLimit)
  router.get('/test-sessions/:sessionId/logs', testReadLimit)
  // Each send or terminate reads the session's build and asks the runner afresh.
  router.post('/test-sessions/:sessionId/instances/:instanceId/events', writeLimit)
  router.post('/test-sessions/:sessionId/instances/:instanceId/terminate', writeLimit)
  // Starting writes files into the session and starts a process there.
  router.on(['POST', 'DELETE'], '/test-sessions/:sessionId/schedules', writeLimit)
  router.use('/workflows/:workflowId/takedown', writeLimit)
  router.post('/api-keys', apiKeyCreateLimit)
  // Approving an agent app makes a key too.
  router.post('/api-keys/oauth-grant', apiKeyCreateLimit)
  router.post('/api-keys/:id/regenerate', apiKeyCreateLimit)
  router.patch('/api-keys/:id', writeLimit)
  router.post('/library/items', writeLimit)
  router.post('/library/items/:id/duplicate', writeLimit)
  router.post('/library/items/:id/move', writeLimit)
  router.patch('/library/items/:id', writeLimit)
  router.delete('/library/items/:id', writeLimit)
  router.post('/library/items/:id/versions', writeLimit)
  router.post('/library/items/:id/versions/:version/restore', writeLimit)
  // A check reads every source of the item: open to readers, so it shares the write budget.
  router.post('/library/items/:id/check', writeLimit)
  router.post('/marketplace/install', marketplaceLimit)
  router.post('/marketplace/uninstall', marketplaceLimit)
  router.post('/marketplace/update', marketplaceLimit)
  router.patch('/assistant-providers/:id', writeLimit)

  // Local dev routes (opt-in via ENABLE_LOCAL_DEV)
  if (options?.enableLocalDev) {
    router.use('/workflows/:workflowId/local-dev/*', requireWorkflowAccess)
    // Running the workflow's code on the host is building it: an Editor's
    // act. Its logs can contain env values and payloads, so reading them is
    // gated the same way — a Viewer has no local-dev surface at all.
    router.use('/workflows/:workflowId/local-dev/*', requireWorkspaceCan('edit'))
    // Starting, stopping and triggering a local wrangler process is run
    // control — not something a read key does. Its own budget for starts
    // (spawning a process on the host), the write budget for stop and
    // trigger: sharing the deploy limiter let a few local triggers block
    // real deploys. The key's cell first, so a refused call spends nothing.
    const localDevStartLimit = createRateLimiter({
      windowMs: 60_000,
      max: 10,
      keyGenerator: userKey,
    })
    for (const action of ['start', 'stop', 'trigger']) {
      router.post(`/workflows/:workflowId/local-dev/${action}`, key('workflows', 'run'))
    }
    router.get('/workflows/:workflowId/local-dev/*', key('workflows', 'read'))
    router.post('/workflows/:workflowId/local-dev/start', localDevStartLimit)
    router.post('/workflows/:workflowId/local-dev/stop', writeLimit)
    router.post('/workflows/:workflowId/local-dev/trigger', writeLimit)
  }

  // After the last mapping and before the first handler: a key on a route
  // none judged is refused — the local-dev handlers included, so one added
  // there without a mapping is session-only like any other.
  router.use(
    '*',
    requireKeyMapped(() => router.routes),
  )

  // The OAuth flow is a person's: a browser redirect, a session cookie and a
  // state row that names them. A key has no browser and no session to bind.
  router.use('/oauth/*', requireSessionAuth)

  // Routes
  if (options?.enableLocalDev) {
    router.route(
      '/workflows',
      localDevRoutes(options.localDevHost ?? createInProcessLocalDevHost()),
    )
  }
  // The page asks whether OAuth is available whichever way this deployment is
  // configured; start/callback only exist when there is a client.
  router.route('/oauth/cloudflare', createCloudflareOAuthStatusRoutes(options?.cloudflareOAuth))
  if (options?.cloudflareOAuth) {
    // Each start holds a pending authorization against the instance-wide cap.
    router.post('/oauth/cloudflare/start', writeLimit)
    router.route(
      '/oauth/cloudflare',
      createCloudflareOAuthRoutes({
        config: options.cloudflareOAuth,
        webUrl: options.webUrl ?? '',
        ...(options.oauthReturnPath && { returnPath: options.oauthReturnPath }),
      }),
    )
  }
  router.route('/workflows', workflows)
  router.route('/workflows', itemPage)
  router.route('/workflows', nameSwitch)
  router.route('/workflows', itemDeploy)
  router.route('/workflows', itemNodes)
  router.route('/workflows', runPage)
  router.route('/workflows', versions)
  router.route('/workflows', source)
  router.route('/workflows', projectFiles)
  router.route('/workflows', workflowCustomNodes)
  router.route('/workflows', deploy)
  router.route('/workflows', functionCall)
  router.route('/run', externalRun)
  router.route('/workflows', runs)
  router.route('/workflows', workflowTestSessions)
  router.route('/workflows', testDatabases)
  router.route('/', testSessions)
  router.route('/connections', createConnectionRoutes())
  router.route('/api-keys', apiKeys)
  router.route('/api-keys', keyChanges)
  router.route('/env-vars', envVars)
  router.route('/projects', projects)
  router.route('/org-page', orgPages)
  router.route('/org-page', orgKeyPages)
  router.route('/org-page', orgMemberPages)
  router.route('/org-page', orgAccountPages)
  router.route('/org-page', orgMarketplacePages)
  router.route('/org-page', createNotificationPages())
  router.route('/notification-channels', createNotificationChannelRoutes())
  router.route('/notification-rules', createNotificationRuleRoutes())
  router.route('/projects', projectAccountPages)
  router.route('/workspaces', workspaceAccountPages)
  router.route('/projects', projectMemberPages)
  router.route('/workspaces', workspaceMemberPages)
  router.route('/projects', projectKeyPages)
  router.route('/workspaces', workspaceKeyPages)
  router.route('/projects', projectPages)
  router.route('/workspaces', workspaces)
  router.route('/workspaces', workspacePages)
  router.route('/workspaces/:id/members', workspaceMembers)
  router.route('/workspaces/:id/invitations', workspaceInvitations)
  router.route('/projects/:id', projectPeople)
  router.route('/projects/:id', projectConnectionRoutes)
  router.route('/workspaces/:id', workspaceAccessRequests)
  router.route('/members', members)
  router.route('/invitations', invitations)
  router.route('/me/invitations', myInvitations)
  router.route('/access-requests', accessRequests)
  router.route('/', scope)
  router.route('/providers', providers)
  router.route('/nodes', nodes)
  router.route('/node-catalog', nodeCatalog)
  router.route('/library', library)
  router.route('/library', libraryTree)
  router.route('/library', libraryFiles)
  router.route('/library', libraryVersions)
  router.route('/marketplace', marketplace)
  router.route('/audit-events', audit)
  router.route('/notifications', notifications)
  router.route('/rail', rail)
  router.route('/releases', releases)
  router.route('/key', keyReach)
  router.route('/account/confirm', createAccountConfirm(auth))
  router.route('/account', account)
  router.route('/account', connectedApps)
  router.route('/orgs', orgLogo)
  if (options?.assistant) {
    const { runtime, fetchApp } = options.assistant
    router.route('/assistant/settings', createAssistantSettingsRoutes(runtime))
    router.route('/assistant', createAssistantRoutes(runtime, fetchApp))
    router.route('/assistant-providers', createAssistantProviderRoutes(runtime))
  }
  mountExtensions(router, options?.extensions ?? [])

  // Global deployments list (across all project's workflows)
  router.get('/deployments', zValidator('query', paginationQuerySchema), async (c) => {
    const db = c.get('db')
    const projectId = c.get('projectId')
    const { cursor, limit } = c.req.valid('query')
    const result = await db.listRecentDeploymentsByProject(
      projectId,
      { cursor, limit },
      c.get('userId'),
      c.get('workspaceId'),
    )
    return c.json(deploymentPageRecord(result))
  })

  // Global runs list: across the project's workflows, or — with a workspace
  // named — that workspace's, with the filters and counts its Runs page shows.
  router.get('/runs', zValidator('query', runsQuerySchema), async (c) => {
    const db = c.get('db')
    const query = c.req.valid('query')
    const workspaceId = c.get('workspaceId')
    if (workspaceId) {
      // One instant for the period and the hourly bars, so the bars add up to the count.
      const now = new Date()
      return c.json(
        workspaceRunPageRecord(
          await db.listWorkspaceRuns(workspaceId, workspaceRunFilter(query, now), now),
        ),
      )
    }
    if (query.result || query.period || query.search || query.workflowId) {
      return c.json({ error: 'Filtering runs needs a workspace' }, 400)
    }
    const result = await db.listRecentRunsByProject(
      c.get('projectId'),
      { cursor: query.cursor, limit: query.limit },
      c.get('userId'),
    )
    return c.json(runPageRecord(result))
  })

  return router
}
