import type { NoticesToClear } from './notice-clearing.js'
import type {
  ItemDeployAccountRow,
  ItemDeploymentDetailRow,
  ItemDeploymentsPage,
  ItemDeployRow,
  ItemCodeChangesRow,
  ItemEnvVarsRow,
  ItemNodeTemplateRows,
  ItemNodesRow,
  ItemPlacedNodesRow,
  ItemRunGraphRow,
  ItemHeadRow,
  ItemLiveAccountRow,
  ItemRemovalRow,
  ItemOverviewRow,
  ItemRunTargetRow,
  ItemRunsPage,
  ItemVersionFields,
  WorkflowCallers,
  CallerViewer,
} from '../item-page-types.js'
import type {
  NewWorkspaceRow,
  ProjectGeneralRow,
  ProjectWelcomeRow,
  WorkspaceGeneralRow,
  WorkspaceItemFilter,
  MoveItemsPage,
  MoveTargetsRow,
  WorkspaceItemsPage,
  WorkspaceWelcomeRow,
} from '../place-page-types.js'
import type {
  BuildPlaceRow,
  ConsentPlaceRow,
  InvitePlaceRow,
  MenuWorkspaceRow,
  MoveOrgRow,
  OrgAdminRow,
  PersonOptionRow,
  PlaceOptionRow,
  ProjectCandidateRow,
  SwitcherOrgRow,
  SwitcherProjectRow,
  SwitcherWorkspaceRow,
  WorkspaceCandidateRow,
  WorkspaceCardRow,
} from '../picker-types.js'
import type {
  CreateLibraryItemData,
  DeploymentLibraryVersion,
  LibraryBundle,
  LibraryBundleRoots,
  LibraryBundleLimits,
  WorkflowCustomNode,
  WorkflowCustomNodeTemplate,
  WorkflowCustomNodeReach,
  LibraryConsumerPlace,
  LibraryConsumers,
  LibraryFile,
  LibraryFileRemoval,
  LibraryFileSummary,
  LibraryFileWrite,
  LibraryItem,
  LibraryItemAccess,
  LibraryItemSources,
  LibraryOwnerScope,
  LibraryOwnerTree,
  LibraryTreeFile,
  LibraryItemUpdateOutcome,
  LibraryMoveOutcome,
  LibraryKind,
  LibraryVersionFile,
  LibrarySummary,
  LibrarySummaryScope,
  LibraryUsages,
  LibraryVersionDetail,
  LibraryVersionImports,
  LibraryResolvedModule,
  LibraryVersionListItem,
  PublishLibraryVersionData,
  PublishLibraryVersionOutcome,
  RestoreLibraryVersionData,
  UpdateLibraryItemData,
} from '../library-types.js'
import { eq, and, desc, or, lt, sql, aliasedTable } from 'drizzle-orm'
import type {
  DatabaseAdapter,
  WorkflowEnvVar,
  WorkflowListFilter,
  WorkflowUpdate,
  WorkflowWithStatus,
} from '../adapter.js'
import type {
  Workflow,
  WorkflowVersion,
  WorkflowVersionListItem,
  DeploymentInFlightRow,
  DeploymentListItem,
  Connection,
  DeployConfigLookup,
  DeployedConnection,
  TakedownTarget,
  WorkflowDeleteOutcome,
  ConnectionDeleteOutcome,
  LiveService,
  RunControlTarget,
  RunStepListRow,
  RunTrackerTarget,
  RunPageRow,
  RunStateWithSteps,
  RunStepsMark,
  RunDetail,
  CreateRunData,
  CallReportOutcome,
  CallReportRecord,
  RunDeliveryOutcome,
  RunDeliveryRecord,
  RunFailure,
  RunStepExtras,
  RunOutcome,
  FailurePlace,
  VersionDeleteCheck,
  VersionSave,
  VersionSaveOutcome,
  LatestVersionForSave,
  NameSwitchRead,
  VersionForRevert,
  LiveDeploymentRow,
  DeployConnection,
  ConnectionListOptions,
  ConnectionAccountRow,
  ConnectionListRow,
  ConnectionPlace,
  ConnectionRefresh,
  CheckedConnectionPlace,
  ConnectionTokenCheck,
  ConnectionUpdate,
  ConnectionFacts,
  ConnectionWrite,
  ExpiringConnectionsCheck,
  AvailableConnectionRow,
  DeployTargetRow,
  ProjectConnectionCreate,
  ProjectConnectionRemoval,
  ProjectConnectionsRows,
  ProjectConnectionSummaryRow,
  CallTargetsOutOfReach,
  CallNotLiveRow,
  CallTargetInputsRow,
  CallOptionRow,
  ResolvedCallTargetRow,
  WorkspaceConnectionChange,
  NodeUsage,
  RunsByWorkflowFilter,
  WorkflowRun,
  RunListRow,
  WorkflowFile,
  WorkflowFileSummary,
  UpsertWorkflowFileData,
  WorkflowFileWrite,
  WorkflowFileRemoval,
  HandlerConversionWrite,
  TestSession,
  TestSessionCutoffs,
  TestSessionStatus,
  TestSessionUsage,
  OwnedTestSession,
  ExpiringTestSession,
  ReserveTestSessionData,
  ReserveTestSessionLimits,
  Deployment,
  DeploymentConfig,
  TestDatabaseWrite,
  ApiKey,
  ApiKeyAuth,
  ApiKeyListItem,
  ResentInvitation,
  RemovedMember,
  KeyPlace,
  KeyReachRow,
  LatestGraph,
  LiveOAuthGrant,
  PendingOAuthGrant,
  RevokedApiKey,
  HeldApiKey,
  KeyEdit,
  KeyReplacement,
  ApiKeyScopedRows,
  ApiKeyScopeTarget,
  ApiKeyTarget,
  CreateApiKeyData,
  WorkspaceKeyCount,
  OrgHomeSummary,
  ProjectSummary,
  WorkspaceSettingsCounts,
  ResourceCounts,
  WorkflowPageSummary,
  WorkspacePageOverview,
  EnvVar,
  OrgEnvVar,
  ShownEnvVar,
  ResolvedProjectVariable,
  ResolvedWorkspaceVariable,
  VariablePlace,
  Project,
  ProjectRecordRow,
  WorkspaceRecordRow,
  ProjectListItem,
  ProjectLocks,
  WorkspaceLocks,
  LockRow,
  SharingRow,
  SharedWorkflowRow,
  SharedWorkflowFilter,
  AuditAlertOptions,
  AuditAlertRow,
  AuditEventInsert,
  NamedWorkspaceMember,
  NamedProjectMember,
  ProjectGrantData,
  ProjectGrantRows,
  ProjectMoveOutcome,
  PersonAuditInsert,
  AccountProfileRow,
  FirstPlaceInsert,
  FirstPlaceResult,
  SecondStepRow,
  SignInLinksRow,
  ConfirmStateRow,
  AccountSessionRow,
  AccountExportRow,
  AuditListFilter,
  AuditEventPage,
  ExpiringKeysCheck,
  NotificationInsert,
  NotificationList,
  NotifiedRecipient,
  RailMarkersRow,
  ReleaseVisitRow,
  FailureCount,
  ProjectRef,
  InstalledNodeRow,
  InstalledNodeBundle,
  CreateVersionData,
  VersionLockRecord,
  MovedWorkflow,
  Workspace,
  WorkspaceOverview,
  WorkspaceIds,
  WorkspaceRef,
  WorkspaceInProjectRef,
  KeyWorkspaceRef,
  KeyProjectHold,
  OrgListing,
  ScopeRows,
  ScopeSlugs,
  CreateWorkspaceData,
  UpdateWorkspaceData,
  WorkspaceRunFilter,
  WorkspaceRunPage,
  MemberRole,
  ProjectAccess,
  WorkspaceAccess,
  WorkflowAccess,
  WorkflowBuildColumns,
  WorkflowInProjectAccess,
  WorkspaceGrant,
  WorkspaceGrantData,
  WorkspacePersonRow,
  WorkspacePeopleRead,
  ProjectMemberRow,
  OrgMemberRow,
  PersonAccessRows,
  AccessGrantData,
  InOrgCheck,
  GrantRows,
  CreateInvitationData,
  InvitationChecks,
  InvitationRow,
  InvitationView,
  PendingInvitationRow,
  AcceptInvitationData,
  AccessRequestRow,
  AccessRequestDecision,
  ImageInsert,
  ImageOwner,
  InlineImageRow,
  ServableImage,
} from '../types.js'
import type { PaginationParams, PaginatedResult } from '../pagination.js'
import { clampLimit, decodeCursor, paginateResults } from '../pagination.js'
import { joinsNewestOf } from './newest-per-parent.js'
import type { TokenCrypto } from '../crypto.js'
import { is } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import {
  type Dialect,
  aliasedFrom,
  fieldOf,
  idList,
  jsonArrayOfValues,
  readJsonArray,
} from './json-array.js'
import { TERMINAL_RUN_STATUSES, type OverviewTables } from './overview-fields.js'
import { RoleFields } from './role-fields.js'
import { ScopeAdapter } from './scope.js'
import { ItemDeployAdapter } from './item-deploy.js'
import { OrgHomeAdapter } from './org-home.js'
import { AccountPagesAdapter } from './account-pages.js'
import type { AccountPageReads } from '../account-page-types.js'
import { MemberListsAdapter } from './member-lists.js'
import { KeyChangesAdapter } from './key-changes.js'
import { KeyListsAdapter } from './key-lists.js'
import { ConnectedAppsAdapter } from './connected-apps.js'
import type { ConnectedAppRevoked, ConnectedAppRow } from '../connected-app-types.js'
import type { MemberListReads } from '../member-list-types.js'
import type { KeyListOf, KeyListPage, KeyListQuery } from '../key-list-types.js'
import type { HomeProjectRow, HomeProjectsQuery } from '../org-home-types.js'
import { PickersAdapter } from './pickers.js'
import { PlacePagesAdapter } from './place-pages.js'
import { ItemNodesAdapter } from './item-nodes.js'
import { ItemPageAdapter } from './item-page.js'
import { SummaryAdapter } from './summaries.js'
import { AccessAdapter } from './access.js'
import { InvitationsAdapter } from './invitations.js'
import { AccessRequestsAdapter } from './access-requests.js'
import { WorkspacesAdapter } from './workspaces.js'
import { WorkspaceRunsAdapter } from './workspace-runs.js'
import { WorkflowsAdapter } from './workflows.js'
import { SharedWorkflowsAdapter } from './shared-workflows.js'
import { CallTargetsAdapter } from './call-targets.js'
import { AssistantActionsAdapter } from './assistant-actions.js'
import { AssistantChatsAdapter } from './assistant-chats.js'
import { AssistantMentionsAdapter } from './assistant-mentions.js'
import { AssistantProposalsAdapter } from './assistant-proposals.js'
import { AssistantSettingsAdapter } from './assistant-settings.js'
import { AssistantUndoAdapter } from './assistant-undo.js'
import { AssistantUsageAdapter } from './assistant-usage.js'
import { AuditAdapter } from './audit.js'
import { NotificationsAdapter } from './notifications.js'
import { NotificationChannelsAdapter } from './notification-channels.js'
import { AlertsAdapter } from './alerts.js'
import { VersionsAdapter } from './versions.js'
import { VersionSavesAdapter } from './version-saves.js'
import { ConnectionsAdapter } from './connections.js'
import { ProjectConnectionsAdapter } from './project-connections.js'
import { RunsAdapter } from './runs.js'
import { RunDeliveriesAdapter } from './run-deliveries.js'
import { RunStepsAdapter } from './run-steps.js'
import { WorkflowFilesAdapter } from './workflow-files.js'
import { TestSessionsAdapter } from './test-sessions.js'
import { DeploymentsAdapter } from './deployments.js'
import { settledAttempt } from './live-deployment.js'
import type {
  CancelDeploymentAnswer,
  SettleDeploymentData,
  StartDeploymentData,
  StartDeploymentResult,
} from '../deployment-status.js'
import { ApiKeysAdapter } from './api-keys.js'
import { EnvVarsAdapter } from './env-vars.js'
import { ProjectsAdapter } from './projects.js'
import { InstalledNodesAdapter } from './installed-nodes.js'
import { TestDatabasesAdapter } from './test-databases.js'
import { DeploymentConfigsAdapter } from './deployment-configs.js'
import { AccountAdapter } from './account.js'
import { FirstRunAdapter } from './first-run.js'
import { ImagesAdapter } from './images.js'
import { LibraryFields, type LibraryTables } from './library-fields.js'
import { LibraryFilesAdapter } from './library-files.js'
import { LibraryFileWritesAdapter } from './library-file-writes.js'
import { WorkflowFileWritesAdapter } from './workflow-file-writes.js'
import { LibraryItemsAdapter } from './library-items.js'
import { LibraryUsagesAdapter } from './library-usages.js'
import { LibraryBundleAdapter } from './library-bundle.js'
import { LibraryCustomNodesAdapter } from './library-custom-nodes.js'
import { LibraryVersionsAdapter } from './library-versions.js'
import type { CallerNameable, WorkflowCallTables } from './workflow-calls.js'

export interface SchemaRef {
  workflows: unknown
  workflowVersions: unknown
  connections: unknown
  connectionProjects?: unknown
  projectConnections?: unknown
  workspaceConnections?: unknown
  workflowRuns: unknown
  /** A test with the app's own tables only leaves it out. */
  runReportKeys?: unknown
  workflowRunSteps: unknown
  workflowFiles: unknown
  testSessions: unknown
  workflowTestDatabases: unknown
  deployments: unknown
  deploymentConfigs: unknown
  apiKeys: unknown
  apiKeyProjects: unknown
  apiKeyWorkspaces: unknown
  envVars: unknown
  envVarWorkspaces: unknown
  envVarProjects: unknown
  projects: unknown
  workspaces: unknown
  installedNodes: unknown
  member?: unknown
  organization?: unknown
  user?: unknown
  session?: unknown
  account?: unknown
  /** One-time proofs (sign-in links): purged once they have run out. */
  verification?: unknown
  /** Agent apps' tokens and used client assertions: purged once they have run out. */
  oauthAccessToken?: unknown
  oauthRefreshToken?: unknown
  oauthClientAssertion?: unknown
  /** Agent apps, for their names on each person's Connected apps list. */
  oauthClient?: unknown
  twoFactor?: unknown
  passkey?: unknown
  invitation?: unknown
  projectMembers?: unknown
  workspaceMembers?: unknown
  invitationPlaces?: unknown
  accessRequests?: unknown
  auditEvents?: unknown
  notifications?: unknown
  releaseVisits?: unknown
  notificationChannels?: unknown
  notificationRules?: unknown
  notificationRuleVersions?: unknown
  notificationMessages?: unknown
  notificationDeliveries?: unknown
  images?: unknown
  libraryItems?: unknown
  workflowCalls?: unknown
  libraryItemFiles?: unknown
  libraryVersions?: unknown
  libraryUsages?: unknown
  deploymentLibraryVersions?: unknown
  assistantSettings?: unknown
  assistantModels?: unknown
  assistantChats?: unknown
  assistantTurns?: unknown
  assistantRounds?: unknown
  assistantUndo?: unknown
  assistantProposals?: unknown
  assistantUsage?: unknown
  assistantActions?: unknown
}

export interface DrizzleAdapterOptions {
  tokenCrypto?: TokenCrypto
  /**
   * Renews a short-lived credential on read (OAuth access tokens). The app
   * supplies it; the db package never calls a provider itself.
   */
  refreshConnection?: ConnectionRefresh
  /**
   * Which SQL the JSON aggregates are spelled in. Read off the drizzle
   * instance when omitted (sqlite covers D1 too); set it only to override.
   */
  dialect?: Dialect
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function detectDialect(db: any): Dialect {
  return is(db.dialect, PgDialect) ? 'pg' : 'sqlite'
}

export class DrizzleDatabaseAdapter implements DatabaseAdapter {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private _db: any
  private _schema: SchemaRef
  private _workflows: WorkflowsAdapter
  private _shared: SharedWorkflowsAdapter
  private _callTargets: CallTargetsAdapter
  private _audit: AuditAdapter
  private _notifications: NotificationsAdapter
  readonly notificationChannels: NotificationChannelsAdapter
  readonly alerts: AlertsAdapter
  readonly assistantSettings: AssistantSettingsAdapter
  readonly assistantChats: AssistantChatsAdapter
  readonly assistantActions: AssistantActionsAdapter
  readonly assistantUndo: AssistantUndoAdapter
  readonly assistantProposals: AssistantProposalsAdapter
  readonly assistantMentions: AssistantMentionsAdapter
  readonly assistantUsage: AssistantUsageAdapter
  private _versions: VersionsAdapter
  private _versionSaves: VersionSavesAdapter
  private _connections: ConnectionsAdapter
  private _projectConnections: ProjectConnectionsAdapter
  private _runs: RunsAdapter
  private _runDeliveries: RunDeliveriesAdapter
  private _runSteps: RunStepsAdapter
  private _workflowFiles: WorkflowFilesAdapter
  private _workflowFileWrites: WorkflowFileWritesAdapter
  private _testSessions: TestSessionsAdapter
  private _deployments: DeploymentsAdapter
  private _apiKeys: ApiKeysAdapter
  private _envVars: EnvVarsAdapter
  private _projects: ProjectsAdapter
  private _installedNodes: InstalledNodesAdapter
  private _deploymentConfigs: DeploymentConfigsAdapter
  private _testDatabases: TestDatabasesAdapter
  private _account?: AccountAdapter
  private _firstRun: FirstRunAdapter
  private _images: ImagesAdapter
  private _libraryItems: LibraryItemsAdapter
  private _libraryFiles: LibraryFilesAdapter
  private _libraryFileWrites: LibraryFileWritesAdapter
  private _libraryVersions: LibraryVersionsAdapter
  private _libraryUsages: LibraryUsagesAdapter
  private _libraryBundle: LibraryBundleAdapter
  private _libraryCustomNodes: LibraryCustomNodesAdapter
  private _scope: ScopeAdapter
  private _summaries: SummaryAdapter
  private _itemPage: ItemPageAdapter
  private _itemDeploy: ItemDeployAdapter
  private _orgHome: OrgHomeAdapter
  private _keyChanges: KeyChangesAdapter
  private _keyLists: KeyListsAdapter
  private _connectedApps: ConnectedAppsAdapter
  private _accountPages: AccountPagesAdapter
  private _memberLists: MemberListsAdapter
  private _pickers: PickersAdapter
  private _placePages: PlacePagesAdapter
  private _itemNodes: ItemNodesAdapter
  private _access: AccessAdapter
  private _invitations: InvitationsAdapter
  private _accessRequests: AccessRequestsAdapter
  private _workspaces: WorkspacesAdapter
  private _workspaceRuns: WorkspaceRunsAdapter
  private _dialect: Dialect
  private _crypto?: TokenCrypto
  private _tables: OverviewTables
  private _workflowCallTables: WorkflowCallTables

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  constructor(db: any, schema: SchemaRef, options?: DrizzleAdapterOptions) {
    this._db = db
    this._schema = schema
    this._crypto = options?.tokenCrypto
    this._dialect = options?.dialect ?? detectDialect(db)
    // The dashboard's reads join the auth tables; a schema without them (a
    // test with app tables only) fails on first use rather than at construction.
    const tables: OverviewTables = {
      organization: schema.organization,
      member: schema.member,
      user: schema.user,
      session: schema.session,
      projects: schema.projects,
      workspaces: schema.workspaces,
      projectMembers: schema.projectMembers,
      workspaceMembers: schema.workspaceMembers,
      workflows: schema.workflows,
      workflowRuns: schema.workflowRuns,
      deployments: schema.deployments,
      workflowVersions: schema.workflowVersions,
      connections: schema.connections,
    }
    this._tables = tables
    this._workflowCallTables = {
      workflowCalls: schema.workflowCalls,
      workflows: schema.workflows,
      deployments: schema.deployments,
    }
    // The role SQL for the adapters that only filter by it (keys, variables).
    const roles =
      schema.projectMembers && schema.workspaceMembers ? new RoleFields(tables) : undefined
    this._scope = new ScopeAdapter(db, tables, this._dialect)
    const summaryTables = {
      ...tables,
      apiKeys: schema.apiKeys,
      apiKeyProjects: schema.apiKeyProjects,
      apiKeyWorkspaces: schema.apiKeyWorkspaces,
      envVars: schema.envVars,
      envVarProjects: schema.envVarProjects,
      envVarWorkspaces: schema.envVarWorkspaces,
      installedNodes: schema.installedNodes,
      connections: schema.connections,
      libraryItems: schema.libraryItems,
      libraryVersions: schema.libraryVersions,
      deploymentLibraryVersions: schema.deploymentLibraryVersions,
    }
    this._summaries = new SummaryAdapter(db, summaryTables, this._dialect)
    const itemTables = {
      ...summaryTables,
      connectionProjects: schema.connectionProjects,
      projectConnections: schema.projectConnections,
      workflowCalls: schema.workflowCalls,
    }
    this._itemPage = new ItemPageAdapter(db, itemTables, this._dialect)
    this._itemDeploy = new ItemDeployAdapter(
      db,
      {
        ...itemTables,
        workspaceConnections: schema.workspaceConnections,
        deploymentConfigs: schema.deploymentConfigs,
      },
      this._dialect,
    )
    this._orgHome = new OrgHomeAdapter(db, summaryTables, this._dialect)
    this._pickers = new PickersAdapter(db, summaryTables, this._dialect)
    this._placePages = new PlacePagesAdapter(
      db,
      {
        ...itemTables,
        envVars: schema.envVars,
        envVarProjects: schema.envVarProjects,
        envVarWorkspaces: schema.envVarWorkspaces,
        apiKeys: schema.apiKeys,
        apiKeyProjects: schema.apiKeyProjects,
      },
      this._dialect,
    )
    this._access = new AccessAdapter(
      db,
      {
        ...tables,
        apiKeys: schema.apiKeys,
        apiKeyProjects: schema.apiKeyProjects,
        apiKeyWorkspaces: schema.apiKeyWorkspaces,
        invitation: schema.invitation,
        invitationPlaces: schema.invitationPlaces,
        envVars: schema.envVars,
        envVarProjects: schema.envVarProjects,
        connections: schema.connections,
        connectionProjects: schema.connectionProjects,
        projectConnections: schema.projectConnections,
        workspaceConnections: schema.workspaceConnections,
      },
      this._dialect,
    )
    this._invitations = new InvitationsAdapter(
      db,
      { ...tables, invitation: schema.invitation, invitationPlaces: schema.invitationPlaces },
      this._dialect,
    )
    this._accessRequests = new AccessRequestsAdapter(
      db,
      { ...tables, accessRequests: schema.accessRequests },
      this._dialect,
    )
    this._workspaces = new WorkspacesAdapter(db, tables, this._dialect)
    this._workspaceRuns = new WorkspaceRunsAdapter(db, tables, this._dialect)
    this._workflows = new WorkflowsAdapter(db, schema.workflows, schema.workspaces, {
      deployments: schema.deployments,
      workflowVersions: schema.workflowVersions,
      connections: schema.connections,
      workflows: schema.workflows,
      projects: schema.projects,
    })
    this._shared = new SharedWorkflowsAdapter(db, tables, this._dialect)
    this._callTargets = new CallTargetsAdapter(db, tables, this._dialect)
    this._audit = new AuditAdapter(
      db,
      {
        auditEvents: schema.auditEvents,
        organization: schema.organization,
        member: schema.member,
        user: schema.user,
        projects: schema.projects,
        workspaces: schema.workspaces,
        notificationRules: schema.notificationRules,
        notificationChannels: schema.notificationChannels,
      },
      this._dialect,
    )
    this._notifications = new NotificationsAdapter(
      db,
      {
        ...tables,
        notifications: schema.notifications,
        releaseVisits: schema.releaseVisits,
        accessRequests: schema.accessRequests,
        assistantSettings: schema.assistantSettings,
        apiKeys: schema.apiKeys,
        apiKeyProjects: schema.apiKeyProjects,
        apiKeyWorkspaces: schema.apiKeyWorkspaces,
        invitation: schema.invitation,
        connections: schema.connections,
      },
      this._dialect,
    )
    const channelTables = {
      notificationChannels: schema.notificationChannels,
      notificationRules: schema.notificationRules,
      notificationRuleVersions: schema.notificationRuleVersions,
      notificationMessages: schema.notificationMessages,
      notificationDeliveries: schema.notificationDeliveries,
      organization: schema.organization,
      member: schema.member,
      user: schema.user,
    }
    this.notificationChannels = new NotificationChannelsAdapter(
      db,
      channelTables,
      this._dialect,
      options?.tokenCrypto,
    )
    this.alerts = new AlertsAdapter(
      db,
      {
        ...channelTables,
        projects: schema.projects,
        workspaces: schema.workspaces,
        apiKeys: schema.apiKeys,
        apiKeyProjects: schema.apiKeyProjects,
        apiKeyWorkspaces: schema.apiKeyWorkspaces,
        connections: schema.connections,
      },
      this._dialect,
      options?.tokenCrypto,
    )
    this._versions = new VersionsAdapter(
      db,
      schema.workflowVersions,
      schema.user,
      schema.workflows,
      schema.deployments,
      this._dialect,
    )
    this._connections = new ConnectionsAdapter(
      db,
      {
        connections: schema.connections,
        connectionProjects: schema.connectionProjects,
        projectConnections: schema.projectConnections,
        organization: schema.organization,
        projects: schema.projects,
        deployments: schema.deployments,
        deploymentConfigs: schema.deploymentConfigs,
        workflowRuns: schema.workflowRuns,
        workflowVersions: schema.workflowVersions,
        workflows: schema.workflows,
        runReportKeys: schema.runReportKeys,
        member: schema.member,
        user: schema.user,
        notifications: schema.notifications,
      },
      this._dialect,
      options?.tokenCrypto,
      roles,
      options?.refreshConnection,
    )
    const accountTables = {
      connections: schema.connections,
      connectionProjects: schema.connectionProjects,
      projectConnections: schema.projectConnections,
      workspaceConnections: schema.workspaceConnections,
      projects: schema.projects,
      workspaces: schema.workspaces,
      workflows: schema.workflows,
      deployments: schema.deployments,
      workflowVersions: schema.workflowVersions,
      user: schema.user,
      notifications: schema.notifications,
    }
    this._projectConnections = new ProjectConnectionsAdapter(
      db,
      accountTables,
      this._dialect,
      options?.tokenCrypto,
      roles,
    )
    this._accountPages = new AccountPagesAdapter(db, accountTables, this._dialect, roles)
    this._runs = new RunsAdapter(
      db,
      schema.workflowRuns,
      schema.workflows,
      schema.deployments,
      {
        projects: schema.projects,
        workspaces: schema.workspaces,
        organization: schema.organization,
      },
      schema.workflowRunSteps,
      this._dialect,
    )
    this._runDeliveries = new RunDeliveriesAdapter(
      db,
      {
        runs: schema.workflowRuns,
        steps: schema.workflowRunSteps,
        keys: schema.runReportKeys,
        workflows: schema.workflows,
        versions: schema.workflowVersions,
        projects: schema.projects,
        connections: schema.connections,
        deployments: schema.deployments,
      },
      this._dialect,
    )
    this._runSteps = new RunStepsAdapter(
      db,
      schema.workflowRunSteps,
      schema.workflowRuns,
      this._dialect,
    )
    this._workflowFiles = new WorkflowFilesAdapter(db, schema.workflowFiles)
    this._testSessions = new TestSessionsAdapter(
      db,
      schema.testSessions,
      schema.workflows,
      new RoleFields(this._tables),
    )
    this._deployments = new DeploymentsAdapter(
      db,
      schema.deployments,
      schema.user,
      schema.workflowVersions,
      schema.connections,
      schema.workflows,
      schema.projects,
      schema.deploymentLibraryVersions,
      schema.runReportKeys,
      schema.deploymentConfigs,
      this._dialect,
    )
    const keyTables = {
      apiKeys: schema.apiKeys,
      apiKeyProjects: schema.apiKeyProjects,
      apiKeyWorkspaces: schema.apiKeyWorkspaces,
      projects: schema.projects,
      workspaces: schema.workspaces,
      user: schema.user,
      member: schema.member,
      projectMembers: schema.projectMembers,
      workspaceMembers: schema.workspaceMembers,
      organization: schema.organization,
    }
    this._apiKeys = new ApiKeysAdapter(db, keyTables, this._dialect, roles)
    this._keyChanges = new KeyChangesAdapter(
      db,
      { ...keyTables, notifications: schema.notifications },
      roles,
    )
    this._keyLists = new KeyListsAdapter(db, keyTables, this._dialect)
    this._connectedApps = new ConnectedAppsAdapter(
      db,
      { ...keyTables, organization: schema.organization, oauthClient: schema.oauthClient },
      this._dialect,
      roles,
    )
    this._memberLists = new MemberListsAdapter(db, tables, this._dialect)
    this._envVars = new EnvVarsAdapter(
      db,
      {
        envVars: schema.envVars,
        projects: schema.projects,
        workspaces: schema.workspaces,
        envVarWorkspaces: schema.envVarWorkspaces,
        envVarProjects: schema.envVarProjects,
        organization: schema.organization,
      },
      this._dialect,
      options?.tokenCrypto,
      roles,
    )
    this._projects = new ProjectsAdapter(db, tables, this._dialect)
    this._installedNodes = new InstalledNodesAdapter(
      db,
      schema.installedNodes,
      {
        workflows: schema.workflows,
        workflowVersions: schema.workflowVersions,
        projects: schema.projects,
      },
      this._dialect,
    )
    this._deploymentConfigs = new DeploymentConfigsAdapter(
      db,
      schema.deploymentConfigs,
      this._dialect,
    )
    this._testDatabases = new TestDatabasesAdapter(
      db,
      schema.workflowTestDatabases,
      options?.tokenCrypto,
    )
    this._images = new ImagesAdapter(
      db,
      {
        images: schema.images,
        user: schema.user,
        organization: schema.organization,
      },
      this._dialect,
    )
    const libraryTables: LibraryTables = {
      libraryItems: schema.libraryItems,
      libraryItemFiles: schema.libraryItemFiles,
      libraryVersions: schema.libraryVersions,
      libraryUsages: schema.libraryUsages,
      deploymentLibraryVersions: schema.deploymentLibraryVersions,
      projects: schema.projects,
      workspaces: schema.workspaces,
      workflows: schema.workflows,
      deployments: schema.deployments,
      user: schema.user,
      member: schema.member,
      installedNodes: schema.installedNodes,
    }
    const libraryRoles = new RoleFields(tables)
    const libraryFields = new LibraryFields(libraryTables, libraryRoles, this._dialect)
    this._libraryFiles = new LibraryFilesAdapter(db, schema.libraryItemFiles, this._dialect)
    this._libraryUsages = new LibraryUsagesAdapter(
      db,
      libraryTables,
      libraryFields,
      libraryRoles,
      this._dialect,
    )
    const assistantTables = {
      organization: schema.organization,
      session: schema.session,
      assistantSettings: schema.assistantSettings,
      assistantModels: schema.assistantModels,
      assistantChats: schema.assistantChats,
      assistantTurns: schema.assistantTurns,
      assistantRounds: schema.assistantRounds,
      assistantUndo: schema.assistantUndo,
      assistantProposals: schema.assistantProposals,
      assistantUsage: schema.assistantUsage,
      assistantActions: schema.assistantActions,
      member: schema.member,
      user: schema.user,
      workflows: schema.workflows,
      workspaces: schema.workspaces,
      projects: schema.projects,
      workflowVersions: schema.workflowVersions,
      workflowFiles: schema.workflowFiles,
      deployments: schema.deployments,
      deploymentConfigs: schema.deploymentConfigs,
      libraryItems: schema.libraryItems,
      libraryItemFiles: schema.libraryItemFiles,
      libraryVersions: schema.libraryVersions,
      libraryUsages: schema.libraryUsages,
    }
    this.assistantSettings = new AssistantSettingsAdapter(db, assistantTables, options?.tokenCrypto)
    this.assistantChats = new AssistantChatsAdapter(
      db,
      assistantTables,
      new RoleFields(tables),
      this._dialect,
    )
    this.assistantActions = new AssistantActionsAdapter(db, assistantTables, this._dialect)
    this.assistantUndo = new AssistantUndoAdapter(
      db,
      assistantTables,
      this._workflowCallTables,
      this._libraryUsages,
      this._dialect,
    )
    this.assistantProposals = new AssistantProposalsAdapter(
      db,
      assistantTables,
      new RoleFields(tables),
    )
    this.assistantMentions = new AssistantMentionsAdapter(db, new RoleFields(tables), this._dialect)
    this.assistantUsage = new AssistantUsageAdapter(db, assistantTables)
    this._workflowFileWrites = new WorkflowFileWritesAdapter(
      db,
      {
        workflows: schema.workflows,
        workflowFiles: schema.workflowFiles,
        deploymentConfigs: schema.deploymentConfigs,
      },
      this._dialect,
      this.assistantUndo,
    )
    this._versionSaves = new VersionSavesAdapter(
      db,
      {
        workflowVersions: schema.workflowVersions,
        workflows: schema.workflows,
        workflowFiles: schema.workflowFiles,
      },
      this._workflowCallTables,
      this._versions,
      this._workflowFiles,
      this._libraryUsages,
      this._dialect,
      this.assistantUndo,
    )
    this._libraryFileWrites = new LibraryFileWritesAdapter(
      db,
      libraryTables,
      this._libraryUsages,
      this._dialect,
    )
    this._libraryBundle = new LibraryBundleAdapter(db, this._dialect)
    this._libraryCustomNodes = new LibraryCustomNodesAdapter(db, this._dialect)
    this._itemNodes = new ItemNodesAdapter(db, this._dialect, this._libraryCustomNodes)
    this._libraryItems = new LibraryItemsAdapter(
      db,
      { ...libraryTables, ...tables },
      libraryFields,
      this._libraryFiles,
      this._libraryUsages,
      this._dialect,
    )
    this._libraryVersions = new LibraryVersionsAdapter(
      db,
      libraryTables,
      this._libraryFiles,
      this._libraryUsages,
      this._dialect,
      libraryFields,
    )
    this._firstRun = new FirstRunAdapter(db, tables)
    if (roles) {
      this._account = new AccountAdapter(
        db,
        {
          ...tables,
          account: schema.account,
          twoFactor: schema.twoFactor,
          passkey: schema.passkey,
        },
        this._dialect,
        roles,
      )
    }
  }

  // Membership

  getOrganizationIfMember(
    userId: string,
    ref: { id: string } | { slug: string },
  ): Promise<({ id: string; slug: string; name: string } & MemberRole) | null> {
    return this._scope.getOrganizationIfMember(userId, ref)
  }
  getProjectIfMember(
    userId: string,
    ref: ProjectRef,
    workspace?: WorkspaceInProjectRef,
  ): Promise<ProjectAccess | null> {
    return this._scope.getProjectIfMember(userId, ref, workspace)
  }
  getWorkspaceIfMember(
    userId: string,
    ref: WorkspaceRef | KeyWorkspaceRef,
  ): Promise<WorkspaceAccess | null> {
    return this._scope.getWorkspaceIfMember(userId, ref)
  }
  getWorkflowForUser(userId: string, workflowId: string): Promise<WorkflowAccess | null> {
    return this._scope.getWorkflowForUser(userId, workflowId)
  }
  getWorkflowInProject(
    userId: string,
    workflowId: string,
    ref: ProjectRef,
    workspace?: WorkspaceInProjectRef,
    heldTo?: KeyProjectHold,
  ): Promise<WorkflowInProjectAccess | null> {
    return this._scope.getWorkflowInProject(userId, workflowId, ref, workspace, heldTo)
  }
  getWorkflowForWorkspaceKey(
    userId: string,
    workflowId: string,
    workspaceIds: readonly string[],
    named: WorkspaceInProjectRef,
  ): Promise<WorkflowInProjectAccess | null> {
    return this._scope.getWorkflowForWorkspaceKey(userId, workflowId, workspaceIds, named)
  }
  getWorkspaceInProject(
    projectId: string,
    ref: WorkspaceInProjectRef,
  ): Promise<WorkspaceIds | null> {
    return this._scope.getWorkspaceInProject(projectId, ref)
  }
  listOrganizationsForMember(userId: string): Promise<OrgListing[]> {
    return this._scope.listOrganizationsForMember(userId)
  }
  getScopeBySlugs(userId: string, slugs: ScopeSlugs): Promise<ScopeRows | null> {
    return this._scope.getScopeBySlugs(userId, slugs)
  }

  // Projects
  createProject(data: {
    id: string
    organizationId: string
    name: string
    slug: string
    description?: string
    defaultWorkspaceId: string
    createdBy?: string | null
  }): Promise<{ project: Project; workspace: Workspace }> {
    return this._projects.create(data)
  }
  getProjectMoveOutcome(
    id: string,
    fromOrganizationId: string,
    toOrganizationId: string,
    moverId: string,
  ): Promise<ProjectMoveOutcome | null> {
    return this._projects.getMoveOutcome(id, fromOrganizationId, toOrganizationId, moverId)
  }
  getProjectById(id: string): Promise<Project | null> {
    return this._projects.getById(id)
  }
  countProjectsInOrganization(organizationId: string): Promise<number> {
    return this._projects.countByOrganization(organizationId)
  }
  listProjectsByOrganization(
    organizationId: string,
    userId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<ProjectListItem>> {
    return this._projects.listByOrganization(organizationId, userId, pagination)
  }
  moveProjectToOrganization(
    projectId: string,
    fromOrganizationId: string,
    toOrganizationId: string,
    moverId: string,
  ): Promise<string> {
    return this._access.moveProject(projectId, fromOrganizationId, toOrganizationId, moverId)
  }
  updateProject(
    id: string,
    organizationId: string,
    data: { name?: string; slug?: string; description?: string },
  ): Promise<ProjectRecordRow | null> {
    return this._projects.update(id, organizationId, data)
  }
  deleteProject(id: string, organizationId: string): Promise<boolean> {
    return this._projects.delete(id, organizationId)
  }
  getProjectLocks(id: string, organizationId: string): Promise<ProjectLocks | null> {
    return this._projects.getLocks(id, organizationId)
  }
  setProjectLock(
    id: string,
    organizationId: string,
    userId: string,
    locked: boolean,
  ): Promise<LockRow | null> {
    return this._projects.setLock(id, organizationId, userId, locked)
  }

  // Workspaces
  listWorkspacesByProject(
    projectId: string,
    userId: string,
    people?: WorkspacePeopleRead,
  ): Promise<WorkspaceOverview[]> {
    return this._workspaces.listByProject(projectId, userId, people)
  }
  createWorkspace(
    data: CreateWorkspaceData,
    members?: { userId: string; role: WorkspaceGrant }[],
  ): Promise<Workspace | null> {
    return this._workspaces.create(data, members)
  }
  getWorkspaceById(id: string): Promise<WorkspaceRecordRow | null> {
    return this._workspaces.getById(id)
  }
  updateWorkspace(id: string, data: UpdateWorkspaceData): Promise<WorkspaceRecordRow | null> {
    return this._workspaces.update(id, data)
  }
  deleteWorkspaceUnlessBlocked(id: string): Promise<boolean> {
    return this._workspaces.deleteUnlessBlocked(id)
  }
  getWorkspaceLocks(id: string): Promise<WorkspaceLocks | null> {
    return this._workspaces.getLocks(id)
  }
  setWorkspaceLock(id: string, userId: string, locked: boolean): Promise<LockRow | null> {
    return this._workspaces.setLock(id, userId, locked)
  }
  moveWorkflowsToWorkspace(
    fromWorkspaceId: string,
    toWorkspaceId: string,
    workflowIds: string[],
    movedBy: string,
  ): Promise<MovedWorkflow[]> {
    return this._workspaces.moveWorkflows(fromWorkspaceId, toWorkspaceId, workflowIds, movedBy)
  }
  listWorkspaceRuns(
    workspaceId: string,
    filter: WorkspaceRunFilter,
    now?: Date,
  ): Promise<WorkspaceRunPage> {
    return this._workspaceRuns.listByWorkspace(workspaceId, filter, now)
  }
  orgHomeSummary(
    ref: { id: string } | { slug: string },
    viewerId: string,
  ): Promise<OrgHomeSummary | null> {
    return this._summaries.orgHome(ref, viewerId)
  }
  projectSummary(
    organizationId: string,
    projectId: string,
    now: string,
  ): Promise<ProjectSummary | null> {
    return this._summaries.projectSummary(organizationId, projectId, now)
  }
  workspaceSettingsCounts(
    workspaceId: string,
    now: string,
  ): Promise<WorkspaceSettingsCounts | null> {
    return this._summaries.workspaceSettingsCounts(workspaceId, now)
  }
  workflowPageSummary(workflowId: string, now: Date): Promise<WorkflowPageSummary | null> {
    return this._summaries.workflowSummary(workflowId, now)
  }
  workspacePageOverview(workspaceId: string, now: Date): Promise<WorkspacePageOverview | null> {
    return this._summaries.workspaceOverview(workspaceId, now)
  }
  getItemHead(workflowId: string): Promise<ItemHeadRow | null> {
    return this._itemPage.head(workflowId)
  }
  getItemDeploy(workflowId: string, versionId: string | null): Promise<ItemDeployRow | null> {
    return this._itemDeploy.deploy(workflowId, versionId)
  }
  listItemRunTargets(
    workflowId: string,
    options?: { dropped?: boolean },
  ): Promise<ItemRunTargetRow[]> {
    return this._itemDeploy.runTargets(workflowId, options?.dropped)
  }
  getItemDeployAccount(
    workflowId: string,
    pick: { asked: string | null } | { any: true },
  ): Promise<ItemDeployAccountRow | null> {
    return this._itemDeploy.deployAccount(workflowId, pick)
  }
  getItemEnvVars(workflowId: string): Promise<ItemEnvVarsRow | null> {
    return this._itemDeploy.envVars(workflowId)
  }
  getItemPlacedNodes(
    workflowId: string,
    versionId: string | null,
    reach: WorkflowCustomNodeReach,
  ): Promise<ItemPlacedNodesRow> {
    return this._itemNodes.placed(workflowId, versionId, reach)
  }
  getItemRunGraph(
    workflowId: string,
    runId: string,
    reach: WorkflowCustomNodeReach,
  ): Promise<ItemRunGraphRow> {
    return this._itemNodes.forRun(workflowId, runId, reach)
  }
  getItemNodes(workflowId: string, reach: WorkflowCustomNodeReach): Promise<ItemNodesRow> {
    return this._itemNodes.all(workflowId, reach)
  }
  getItemNodeTemplates(
    workflowId: string,
    named: { nodeIds: string[]; itemIds: string[] },
    reach: WorkflowCustomNodeReach,
  ): Promise<ItemNodeTemplateRows> {
    return this._itemNodes.templates(workflowId, named, reach)
  }
  getItemCodeChanges(workflowId: string, known: string | null): Promise<ItemCodeChangesRow> {
    return this._itemNodes.codeChanges(workflowId, known)
  }
  getItemGraph(workflowId: string, versionId: string): Promise<string | null> {
    return this._itemNodes.graph(workflowId, versionId)
  }
  getItemOverview(workflowId: string, now: Date): Promise<ItemOverviewRow | null> {
    return this._itemPage.overview(workflowId, now)
  }
  listItemVersions(
    workflowId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<ItemVersionFields>> {
    return this._itemPage.versions(workflowId, pagination)
  }
  listItemRuns(
    workflowId: string,
    now: Date,
    pagination?: PaginationParams,
    filter?: RunsByWorkflowFilter,
  ): Promise<ItemRunsPage> {
    return this._itemPage.runs(workflowId, now, pagination, filter)
  }
  listItemRunStatuses(
    workflowId: string,
    runIds: string[],
  ): Promise<{ id: string; status: string }[]> {
    return this._itemPage.runStatuses(workflowId, runIds)
  }
  listSwitcherOrgs(userId: string): Promise<SwitcherOrgRow[]> {
    return this._pickers.switcherOrgs(userId)
  }
  listProjectOptions(organizationId: string, viewerId: string): Promise<PlaceOptionRow[]> {
    return this._pickers.projectOptions(organizationId, viewerId)
  }
  listHomeProjects(
    organizationId: string,
    viewerId: string,
    query: HomeProjectsQuery,
  ): Promise<PaginatedResult<HomeProjectRow>> {
    return this._orgHome.projects(organizationId, viewerId, query)
  }
  listKeyRows(of: KeyListOf, query: KeyListQuery): Promise<KeyListPage> {
    return this._keyLists.list(of, query)
  }
  listConnectedApps(
    userId: string,
    now: string,
    keepExpiredMs: number,
  ): Promise<ConnectedAppRow[]> {
    return this._connectedApps.list(userId, now, keepExpiredMs)
  }
  revokeConnectedApps(
    userId: string,
    id: string | null,
    now: string,
    keepExpiredMs: number,
  ): Promise<ConnectedAppRevoked[]> {
    return this._connectedApps.revoke(userId, id, now, keepExpiredMs)
  }
  listSwitcherProjects(organizationId: string, viewerId: string): Promise<SwitcherProjectRow[]> {
    return this._pickers.switcherProjects(organizationId, viewerId)
  }
  listBuildPlaces(organizationId: string, viewerId: string): Promise<BuildPlaceRow[]> {
    return this._pickers.buildPlaces(organizationId, viewerId)
  }
  listConsentPlaces(organizationId: string, viewerId: string): Promise<ConsentPlaceRow[]> {
    return this._pickers.consentPlaces(organizationId, viewerId)
  }
  listInvitePlaces(organizationId: string, viewerId: string): Promise<InvitePlaceRow[]> {
    return this._pickers.invitePlaces(organizationId, viewerId)
  }
  getLandingProject(
    organizationId: string,
    viewerId: string,
    recent: string[],
  ): Promise<string | null> {
    return this._pickers.landingProject(organizationId, viewerId, recent)
  }
  listProjectSlugs(organizationId: string, viewerId: string, prefix: string): Promise<string[]> {
    return this._pickers.projectSlugs(organizationId, viewerId, prefix)
  }
  listPeopleOptions(
    organizationId: string,
    viewerId: string,
    options: { seeAll: boolean; notInWholeProject?: string },
  ): Promise<PersonOptionRow[]> {
    return this._pickers.people(organizationId, viewerId, options)
  }
  listOrgAdmins(organizationId: string, viewerId: string): Promise<OrgAdminRow[]> {
    return this._pickers.orgAdmins(organizationId, viewerId)
  }
  listWorkspaceOptions(projectId: string, viewerId: string): Promise<PlaceOptionRow[]> {
    return this._pickers.workspaceOptions(projectId, viewerId)
  }
  listSwitcherWorkspaces(projectId: string, viewerId: string): Promise<SwitcherWorkspaceRow[]> {
    return this._pickers.switcherWorkspaces(projectId, viewerId)
  }
  listMenuWorkspaces(projectId: string, viewerId: string): Promise<MenuWorkspaceRow[]> {
    return this._pickers.menuWorkspaces(projectId, viewerId)
  }
  listWorkspaceCards(projectId: string, viewerId: string): Promise<WorkspaceCardRow[]> {
    return this._pickers.workspaceCards(projectId, viewerId)
  }
  listWorkspaceSlugs(projectId: string, prefix: string): Promise<string[]> {
    return this._pickers.workspaceSlugs(projectId, prefix)
  }
  listProjectCandidates(
    projectId: string,
    viewerId: string,
    options: { seeAll: boolean },
  ): Promise<ProjectCandidateRow[]> {
    return this._pickers.projectCandidates(projectId, viewerId, options)
  }
  listWorkspaceCandidates(
    workspaceId: string,
    viewerId: string,
    options: { seeAll: boolean },
  ): Promise<WorkspaceCandidateRow[]> {
    return this._pickers.workspaceCandidates(workspaceId, viewerId, options)
  }
  listMoveOrgs(projectId: string, viewerId: string): Promise<MoveOrgRow[]> {
    return this._pickers.moveOrgs(projectId, viewerId)
  }
  getProjectGeneral(projectId: string, viewerId: string): Promise<ProjectGeneralRow | null> {
    return this._placePages.projectGeneral(projectId, viewerId)
  }
  listProjectRemoval(projectId: string, viewerId: string): Promise<string[]> {
    return this._placePages.projectRemoval(projectId, viewerId)
  }
  getProjectWelcome(
    projectId: string,
    viewerId: string,
    now: string,
  ): Promise<ProjectWelcomeRow | null> {
    return this._placePages.projectWelcome(projectId, viewerId, now)
  }
  getNewWorkspace(projectId: string, now: string): Promise<NewWorkspaceRow | null> {
    return this._placePages.newWorkspace(projectId, now)
  }
  getWorkspaceGeneral(workspaceId: string): Promise<WorkspaceGeneralRow | null> {
    return this._placePages.workspaceGeneral(workspaceId)
  }
  getWorkspaceWelcome(workspaceId: string, now: string): Promise<WorkspaceWelcomeRow | null> {
    return this._placePages.workspaceWelcome(workspaceId, now)
  }
  listWorkspaceItems(
    workspaceId: string,
    kind: 'workflow' | 'script',
    filter: WorkspaceItemFilter,
    pagination?: PaginationParams,
  ): Promise<WorkspaceItemsPage | null> {
    return this._placePages.workspaceItems(workspaceId, kind, filter, pagination)
  }
  opensAnotherWorkspace(workspaceId: string, viewerId: string): Promise<boolean | null> {
    return this._placePages.opensAnotherWorkspace(workspaceId, viewerId)
  }
  pageProjectAccounts(...args: Parameters<AccountPageReads['pageProjectAccounts']>) {
    return this._accountPages.projectAccounts(...args)
  }
  pageWorkspaceAccounts(...args: Parameters<AccountPageReads['pageWorkspaceAccounts']>) {
    return this._accountPages.workspaceAccounts(...args)
  }
  listAccountOptions(...args: Parameters<AccountPageReads['listAccountOptions']>) {
    return this._accountPages.options(...args)
  }
  listDefaultAccountOptions(...args: Parameters<AccountPageReads['listDefaultAccountOptions']>) {
    return this._accountPages.defaultOptions(...args)
  }
  getAccountRemoval(...args: Parameters<AccountPageReads['getAccountRemoval']>) {
    return this._accountPages.accountRemoval(...args)
  }
  pageOrgMembers(...args: Parameters<MemberListReads['pageOrgMembers']>) {
    return this._memberLists.orgMembers(...args)
  }
  pageProjectWide(...args: Parameters<MemberListReads['pageProjectWide']>) {
    return this._memberLists.projectWide(...args)
  }
  pageProjectWorkspaceOnly(...args: Parameters<MemberListReads['pageProjectWorkspaceOnly']>) {
    return this._memberLists.projectWorkspaceOnly(...args)
  }
  pageWorkspaceMembers(...args: Parameters<MemberListReads['pageWorkspaceMembers']>) {
    return this._memberLists.workspaceMembers(...args)
  }
  pageInvitations(...args: Parameters<MemberListReads['pageInvitations']>) {
    return this._invitations.pageByOrganization(...args)
  }
  getMoveTargets(workspaceId: string, viewerId: string): Promise<MoveTargetsRow | null> {
    return this._placePages.moveTargets(workspaceId, viewerId)
  }
  listMoveItems(workspaceId: string, pagination?: PaginationParams): Promise<MoveItemsPage | null> {
    return this._placePages.moveItems(workspaceId, pagination)
  }
  listItemDeployments(
    workflowId: string,
    pagination?: PaginationParams,
  ): Promise<ItemDeploymentsPage> {
    return this._itemPage.deployments(workflowId, pagination)
  }
  getItemDeployment(
    workflowId: string,
    deploymentId: string,
  ): Promise<ItemDeploymentDetailRow | null> {
    return this._itemPage.deployment(workflowId, deploymentId)
  }
  listItemLiveAccounts(workflowId: string): Promise<ItemLiveAccountRow[]> {
    return this._itemPage.liveAccounts(workflowId)
  }
  getItemRemoval(workflowId: string, viewer: CallerViewer): Promise<ItemRemovalRow | null> {
    return this._itemPage.removal(workflowId, this._callerNameable(viewer))
  }
  getWorkflowCallers(
    workflowId: string,
    viewer: CallerViewer,
    options?: { otherWorkspacesOnly?: boolean },
  ): Promise<WorkflowCallers> {
    return this._itemPage.callers(workflowId, {
      ...options,
      nameable: this._callerNameable(viewer),
    })
  }
  /** Which callers `viewer` may see named: their workspaces, and a workspace key's own. */
  private _callerNameable(viewer: CallerViewer): CallerNameable {
    const roles = this._roles()
    return (workspaceId) => {
      const visible = roles.workflowVisible(viewer.userId, workspaceId)
      if (!viewer.workspaceIds) return visible
      return sql`(${visible} and ${workspaceId} in ${idList(this._dialect, [...viewer.workspaceIds])})`
    }
  }
  resourceCounts(organizationId: string): Promise<ResourceCounts> {
    return this._summaries.resourceCounts(organizationId)
  }

  // Access: people, grants, the access editor
  listOrgMembers(
    organizationId: string,
    viewerId: string,
    options?: { seeAll?: boolean },
  ): Promise<OrgMemberRow[]> {
    return this._access.listOrgMembers(organizationId, viewerId, options)
  }
  getPersonAccess(
    organizationId: string,
    userId: string,
    addToProjectSlug?: string,
  ): Promise<PersonAccessRows | null> {
    return this._access.getPersonAccess(organizationId, userId, addToProjectSlug)
  }
  checkInOrganization(
    organizationId: string,
    refs: { userId?: string; userIds?: string[]; projectIds?: string[]; workspaceIds?: string[] },
  ): Promise<InOrgCheck> {
    return this._access.checkInOrganization(organizationId, refs)
  }
  setOrgRole(organizationId: string, userId: string, role: string): Promise<boolean> {
    return this._access.setOrgRole(organizationId, userId, role)
  }
  saveAccess(
    organizationId: string,
    userId: string,
    grant: AccessGrantData,
    createdBy: string,
    caller: { callerIsOwner: boolean },
  ): Promise<void> {
    return this._access.saveAccess(organizationId, userId, grant, createdBy, caller)
  }
  removeOrgMember(
    organizationId: string,
    userId: string,
    caller: { callerIsOwner: boolean },
  ): Promise<RemovedMember | null> {
    return this._access.removeMember(organizationId, userId, caller)
  }
  listWorkspacePeople(workspaceId: string): Promise<WorkspacePersonRow[]> {
    return this._access.listWorkspacePeople(workspaceId)
  }
  listProjectMembers(projectId: string, viewerId: string): Promise<ProjectMemberRow[]> {
    return this._access.listProjectMembers(projectId, viewerId)
  }
  getGrantRows(workspaceId: string, userId: string): Promise<GrantRows | null> {
    return this._access.grantRowsOf(workspaceId, userId)
  }
  addWorkspaceMember(data: WorkspaceGrantData): Promise<NamedWorkspaceMember | null> {
    return this._access.addWorkspaceMember(data)
  }
  addProjectMember(data: ProjectGrantData): Promise<NamedProjectMember | null> {
    return this._access.addProjectMember(data)
  }
  addWorkspaceGrants(data: {
    projectId: string
    workspaceIds: string[]
    userId: string
    role: WorkspaceGrant
    createdBy: string
  }): Promise<(NamedWorkspaceMember & { workspaceName: string })[]> {
    return this._access.addWorkspaceGrants(data)
  }
  projectGrantRows(
    projectId: string,
    userId: string,
    workspaceIds?: string[],
  ): Promise<ProjectGrantRows | null> {
    return this._access.projectGrantRows(projectId, userId, workspaceIds)
  }
  setWorkspaceGrant(
    workspaceId: string,
    userId: string,
    role: WorkspaceGrant,
  ): Promise<(NamedWorkspaceMember & { changed: boolean }) | null> {
    return this._access.setWorkspaceGrant(workspaceId, userId, role)
  }
  removeWorkspaceGrant(
    workspaceId: string,
    userId: string,
  ): Promise<{ role: string; personName: string | null } | null> {
    return this._access.removeWorkspaceGrant(workspaceId, userId)
  }
  getOrgRole(organizationId: string, userId: string): Promise<string | null> {
    return this._access.orgRoleOf(organizationId, userId)
  }

  // Invitations
  invitationChecks(
    organizationId: string,
    refs: {
      projectIds: string[]
      workspaceIds: string[]
      emails: string[]
      now: string
      inProject?: string
      wording?: {
        inviterId: string
        places: { projectId: string; workspaceId: string | null; role: string }[]
      }
    },
  ): Promise<InvitationChecks> {
    return this._invitations.checks(organizationId, refs)
  }
  createInvitations(
    invitations: CreateInvitationData[],
    options?: { now?: string; pending?: 'refuse' | 'skip' },
  ): Promise<string[]> {
    return this._invitations.create(invitations, options)
  }
  listInvitations(organizationId: string, viewerId: string, now: string): Promise<InvitationRow[]> {
    return this._invitations.listByOrganization(organizationId, viewerId, now)
  }
  getInvitation(id: string): Promise<InvitationView | null> {
    return this._invitations.getView(id)
  }
  acceptInvitation(data: AcceptInvitationData): Promise<void> {
    return this._invitations.accept(data)
  }
  setInvitationStatus(id: string, from: string, to: string): Promise<boolean> {
    return this._invitations.setStatus(id, from, to)
  }
  cancelInvitation(id: string, organizationId: string): Promise<string | null> {
    return this._invitations.cancel(id, organizationId)
  }
  resendInvitation(
    id: string,
    organizationId: string,
    expiresAt: string,
    unlessExpiresAfter: string,
  ): Promise<ResentInvitation | null> {
    return this._invitations.resend(id, organizationId, expiresAt, unlessExpiresAfter)
  }
  askForNewInvitation(id: string, at: string): Promise<boolean> {
    return this._invitations.askAgain(id, at)
  }
  listInvitationsForEmail(email: string, now: string): Promise<PendingInvitationRow[]> {
    return this._invitations.listForEmail(email, now)
  }

  // Access requests
  getOwnAccessRequest(workspaceId: string, userId: string): Promise<AccessRequestRow | null> {
    return this._accessRequests.getOwnPending(workspaceId, userId)
  }
  createAccessRequest(data: {
    id: string
    workspaceId: string
    userId: string
    now: string
  }): Promise<{ request: AccessRequestRow; created: boolean } | null> {
    return this._accessRequests.create(data)
  }
  getAccessRequestForDecision(
    id: string,
    deciderId: string,
  ): Promise<AccessRequestDecision | null> {
    return this._accessRequests.getForDecision(id, deciderId)
  }
  decideAccessRequest(data: {
    id: string
    status: 'approved' | 'declined'
    decidedBy: string
    now: string
    alreadyEditing: boolean
    grant: { workspaceId: string; userId: string } | null
  }): Promise<boolean> {
    return this._accessRequests.decide(data)
  }

  // Workflows
  createWorkflow(data: {
    id: string
    projectId: string
    workspaceId?: string | null
    createdBy: string
    name: string
    description?: string
    kind?: 'workflow' | 'script'
  }): Promise<Workflow | null> {
    return this._workflows.create(data)
  }
  getWorkflowById(id: string): Promise<Workflow | null> {
    return this._workflows.getById(id)
  }
  getWorkflowBuildColumns(id: string): Promise<WorkflowBuildColumns | null> {
    return this._workflows.getBuildColumns(id)
  }

  async listWorkflowsWithStatus(
    projectId: string,
    pagination?: PaginationParams,
    filter?: WorkflowListFilter,
  ): Promise<PaginatedResult<WorkflowWithStatus>> {
    const limit = clampLimit(pagination?.limit)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = this._schema.workflows as any
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = this._schema.deployments as any
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = this._schema.workflowRuns as any
    // The newest deploy still live on any account: found once, joined by its key.
    const live = aliasedTable(d, 'live')
    const u = aliasedTable(this._tables.user, 'sharer')
    const m = aliasedTable(this._tables.member, 'sharer_member')
    const p = aliasedTable(this._tables.projects, 'sharer_project')

    // The correlated subqueries name the outer table's columns in full, so an
    // "id" can never resolve to the subquery's own table instead of "workflows".
    const wId = sql.raw('"workflows"."id"')
    const terminal = sql.raw(TERMINAL_RUN_STATUSES.map((s) => `'${s}'`).join(', '))

    const conditions = [eq(w.projectId, projectId)]
    if (filter?.workspaceId) conditions.push(eq(w.workspaceId, filter.workspaceId))
    else if (filter?.visibleTo) {
      conditions.push(
        this._roles().workflowVisible(filter.visibleTo, sql.raw('"workflows"."workspace_id"')),
      )
    }
    if (filter?.kind) conditions.push(eq(w.kind, filter.kind))
    if (pagination?.cursor) {
      const { id: cursorId, timestamp } = decodeCursor(pagination.cursor)
      conditions.push(
        or(lt(w.createdAt, timestamp), and(eq(w.createdAt, timestamp), lt(w.id, cursorId)))!,
      )
    }

    const rows = await this._db
      .select({
        id: w.id,
        projectId: w.projectId,
        workspaceId: w.workspaceId,
        name: w.name,
        description: w.description,
        kind: w.kind,
        currentVersionId: w.currentVersionId,
        sharedBy: w.sharedBy,
        sharedAt: w.sharedAt,
        // The sharer's name while they are in the workflow's organization.
        sharedByName: fieldOf(
          sql<
            string | null
          >`(SELECT ${u.name} FROM ${aliasedFrom(u)} WHERE ${u.id} = ${sql.raw('"workflows"."shared_by"')} AND EXISTS (SELECT 1 FROM ${aliasedFrom(m)} INNER JOIN ${aliasedFrom(p)} ON ${p.organizationId} = ${m.organizationId} WHERE ${p.id} = ${sql.raw('"workflows"."project_id"')} AND ${m.userId} = ${u.id}))`,
        ).as('shared_by_name'),
        createdAt: w.createdAt,
        updatedAt: w.updatedAt,
        // The newest live deploy's own number: it outlives a deleted version.
        deployedVersion: live.versionNumber,
        recentRunStatuses:
          sql`(SELECT ${jsonArrayOfValues(this._dialect, sql.raw('recent.status'), sql.raw('recent.created_at DESC, recent.id DESC'))} FROM (SELECT ${r.status} AS status, ${r.createdAt} AS created_at, ${r.id} AS id FROM ${r} WHERE ${r.workflowId} = ${wId} AND ${r.status} IN (${terminal}) ORDER BY ${r.createdAt} DESC, ${r.id} DESC LIMIT 10) AS recent)`.as(
            'recent_run_statuses',
          ),
        // 'success' while it is live on any account (a successful row on an account
        // that still exists); else its newest deploy's status, or null when it never went out
        // (a success on a deleted account is live nowhere, so it is skipped; a running or
        // cancelled deploy changed nothing, so it is skipped too).
        deployStatus: sql<
          string | null
        >`(CASE WHEN ${live.id} IS NOT NULL THEN 'success' ELSE (SELECT ${d.status} FROM ${d} WHERE ${d.workflowId} = ${wId} AND NOT (${d.status} = 'success' AND ${d.connectionId} IS NULL) AND ${settledAttempt(d)} ORDER BY ${d.createdAt} DESC, ${d.id} DESC LIMIT 1) END)`.as(
          'deploy_status',
        ),
        deployVersionId: live.versionId,
        lastRunStatus: sql<
          string | null
        >`(SELECT ${r.status} FROM ${r} WHERE ${r.workflowId} = ${wId} ORDER BY ${r.createdAt} DESC LIMIT 1)`.as(
          'last_run_status',
        ),
        lastRunAt: sql<
          string | null
        >`(SELECT ${r.createdAt} FROM ${r} WHERE ${r.workflowId} = ${wId} ORDER BY ${r.createdAt} DESC LIMIT 1)`
          // A raw subquery skips the column's decoder; pg would return its own text format.
          .mapWith(r.createdAt)
          .as('last_run_at'),
      })
      .from(w)
      .leftJoin(
        live,
        sql`${live.id} = (SELECT ${d.id} FROM ${d} WHERE ${d.workflowId} = ${wId} AND ${d.status} = 'success' AND ${d.connectionId} IS NOT NULL ORDER BY ${d.createdAt} DESC, ${d.id} DESC LIMIT 1)`,
      )
      .where(and(...conditions))
      .orderBy(desc(w.createdAt), desc(w.id))
      .limit(limit + 1)

    const withStatus: WorkflowWithStatus[] = rows.map((row: WorkflowWithStatus) => ({
      ...row,
      recentRunStatuses: readJsonArray<string>(row.recentRunStatuses),
    }))
    return paginateResults(withStatus, limit, (row) => row.createdAt)
  }
  async updateWorkflow(
    id: string,
    { envVarList, ...data }: WorkflowUpdate,
    guard?: { storedEnvVars: string | null },
  ): Promise<Workflow | null> {
    // Encrypted before the statement: the write itself stays one UPDATE.
    const envVars = envVarList && { envVars: await this.storedEnvVars(envVarList) }
    return this._workflows.update(id, { ...data, ...envVars }, guard)
  }
  getWorkflowDeleteBlock(id: string): Promise<'locked' | 'deployed' | 'none' | null> {
    return this._workflows.deleteBlock(id)
  }
  deleteWorkflow(id: string): Promise<WorkflowDeleteOutcome> {
    return this._workflows.delete(id)
  }
  setWorkflowShared(
    id: string,
    workspaceId: string,
    userId: string,
    shared: boolean,
  ): Promise<SharingRow | null> {
    return this._shared.setShared(id, workspaceId, userId, shared)
  }
  listUnreachableCallTargets(
    workflowId: string,
    organizationId: string,
    names: readonly string[],
  ): Promise<CallTargetsOutOfReach> {
    return this._shared.unreachableCallTargets(workflowId, organizationId, names)
  }
  listCallOptions(
    workflowId: string,
    organizationId: string,
    kind: 'workflow' | 'script',
  ): Promise<CallOptionRow[]> {
    return this._callTargets.options(workflowId, organizationId, kind)
  }
  async getCallOption(
    workflowId: string,
    organizationId: string,
    kind: 'workflow' | 'script',
    id: string,
  ): Promise<CallOptionRow | null> {
    const [row] = await this._callTargets.options(workflowId, organizationId, kind, id)
    return row ?? null
  }
  resolveCallTargets(
    workflowId: string,
    organizationId: string,
    connectionId: string,
    ids: readonly string[],
  ): Promise<ResolvedCallTargetRow[]> {
    return this._callTargets.resolve(workflowId, organizationId, connectionId, ids)
  }
  listCallTargetInputs(
    workflowId: string,
    organizationId: string,
    ids: readonly string[],
    kind?: 'workflow' | 'script',
  ): Promise<CallTargetInputsRow[]> {
    return this._callTargets.inputs(workflowId, organizationId, ids, kind)
  }
  listCallTargetsNotLive(
    workflowId: string,
    organizationId: string,
    ids: readonly string[],
  ): Promise<CallNotLiveRow[]> {
    return this._callTargets.notLive(workflowId, organizationId, ids)
  }
  hasAccountOutsideProviders(
    workflowId: string,
    providers: readonly string[],
    connectionId?: string,
  ): Promise<boolean> {
    return this._projectConnections.hasAccountOutside(workflowId, providers, connectionId)
  }
  listSharedWorkflows(
    filter: SharedWorkflowFilter,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<SharedWorkflowRow>> {
    return this._shared.list(filter, pagination)
  }

  // Audit log
  insertAuditEvents(
    rows: AuditEventInsert[],
    alerts?: AuditAlertOptions,
  ): Promise<AuditAlertRow[]> {
    return this._audit.insert(rows, alerts)
  }
  private get account(): AccountAdapter {
    if (!this._account) throw new Error('The account reads need the access tables')
    return this._account
  }

  getAccountProfile(userId: string): Promise<AccountProfileRow | null> {
    return this.account.getProfile(userId)
  }
  getSignInLinks(userId: string): Promise<SignInLinksRow | null> {
    return this.account.getSignInLinks(userId)
  }
  getSecondStep(userId: string): Promise<SecondStepRow | null> {
    return this.account.getSecondStep(userId)
  }

  completeOnboarding(userId: string, now: Date = new Date()): Promise<string | null> {
    return this.account.completeOnboarding(userId, now)
  }

  createFirstPlace(data: FirstPlaceInsert, now: Date = new Date()): Promise<FirstPlaceResult> {
    return this._firstRun.createFirstPlace(data, now)
  }

  listOrganizationSlugs(prefix: string): Promise<string[]> {
    return this._firstRun.organizationSlugs(prefix)
  }

  getConfirmState(sessionId: string, userId: string): Promise<ConfirmStateRow | null> {
    return this.account.getConfirmState(sessionId, userId)
  }

  markSessionConfirmed(sessionId: string, userId: string, now: Date = new Date()): Promise<void> {
    return this.account.markSessionConfirmed(sessionId, userId, now)
  }

  reserveConfirmGuess(
    userId: string,
    max: number,
    lockMs: number,
    now: Date = new Date(),
  ): Promise<{ lockedUntil: string | null } | null> {
    return this.account.reserveConfirmGuess(userId, now, max, lockMs)
  }

  hasSecondStep(userId: string): Promise<boolean> {
    return this.account.hasSecondStep(userId)
  }

  countOwnedOrganizations(userId: string): Promise<number> {
    return this.account.countOwnedOrganizations(userId)
  }

  soleOwnedOrgNames(userId: string): Promise<string[]> {
    return this.account.soleOwnedOrgNames(userId)
  }

  stepDownAsOwner(userId: string): Promise<string[]> {
    return this.account.stepDownAsOwner(userId)
  }

  listAccountSessions(
    userId: string,
    currentSessionId: string,
    now = new Date(),
  ): Promise<AccountSessionRow[]> {
    return this.account.listSessions(userId, currentSessionId, now)
  }

  revokeAccountSession(
    userId: string,
    sessionId: string,
    currentSessionId: string,
  ): Promise<boolean> {
    return this.account.revokeSession(userId, sessionId, currentSessionId)
  }

  revokeOtherAccountSessions(userId: string, currentSessionId: string): Promise<number> {
    return this.account.revokeOtherSessions(userId, currentSessionId)
  }

  exportAccount(
    userId: string,
    currentSessionId: string,
    now = new Date(),
  ): Promise<AccountExportRow | null> {
    return this.account.exportAccount(userId, currentSessionId, now)
  }

  insertPersonAuditEvents(
    entry: PersonAuditInsert,
    alerts?: AuditAlertOptions,
  ): Promise<AuditAlertRow[]> {
    return this._audit.insertForPerson(entry, alerts)
  }
  listAuditEvents(filter: AuditListFilter, pagination?: PaginationParams): Promise<AuditEventPage> {
    return this._audit.list(filter, pagination)
  }
  reserveAuditAttempt(
    attempt: AuditEventInsert,
    since: string,
    ofType?: AuditEventInsert['actorType'],
  ): Promise<FailureCount> {
    return this._audit.reserveAttempt(attempt, since, ofType)
  }
  deleteAuditEvent(id: string): Promise<void> {
    return this._audit.deleteOne(id)
  }
  purgeAuditEvents(before: string): Promise<number> {
    return this._audit.purge(before)
  }

  // Inbox
  notify(entry: NotificationInsert): Promise<NotifiedRecipient[]> {
    return this._notifications.notify(entry)
  }
  clearNotifications(organizationId: string, groupKey: string): Promise<void> {
    return this._notifications.clear(organizationId, groupKey)
  }
  notifyExpiringKeys(check: ExpiringKeysCheck): Promise<number> {
    return this._notifications.notifyExpiringKeys(check)
  }
  listNotifications(
    organizationId: string,
    userId: string,
    limit: number,
  ): Promise<NotificationList> {
    return this._notifications.list(organizationId, userId, limit)
  }
  getRailMarkers(
    userId: string,
    org: { id: string } | { slug: string },
    noteIds: string[],
  ): Promise<RailMarkersRow | null> {
    return this._notifications.railMarkers(userId, org, noteIds)
  }
  markNotificationRead(
    organizationId: string,
    userId: string,
    id: string,
    now: string,
  ): Promise<boolean> {
    return this._notifications.markRead(organizationId, userId, id, now)
  }
  markAllNotificationsRead(organizationId: string, userId: string, now: string): Promise<number> {
    return this._notifications.markAllRead(organizationId, userId, now)
  }
  purgeNotifications(before: string): Promise<number> {
    return this._notifications.purge(before)
  }
  /** Each request for a sign-in link writes a row, and nothing else removes one that has run out. */
  async purgeExpiredVerifications(before: string): Promise<number> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- an auth table, absent from a schema with app tables only
    const v = this._schema.verification as any
    if (!v) return 0
    const rows = await this._db.delete(v).where(lt(v.expiresAt, before)).returning({ id: v.id })
    return rows.length
  }
  /**
   * Agent apps' access and refresh tokens that ran out before `before`, and
   * used client assertions past their expiry. A revoked refresh token stays
   * until it runs out: the sign-in server reads it to catch an old token used
   * again, and then cuts off the chain it belongs to.
   */
  async purgeExpiredOAuthTokens(before: string): Promise<number> {
    // Auth tables, absent from a schema with app tables only.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const schema = this._schema as any
    const { oauthAccessToken: a, oauthRefreshToken: r, oauthClientAssertion: ca } = schema
    if (!a || !r || !ca) return 0
    // Three tables, nothing read across them: one statement each, at once.
    const [access, refresh, assertions] = await Promise.all([
      this._db.delete(a).where(lt(a.expiresAt, before)).returning({ id: a.id }),
      this._db.delete(r).where(lt(r.expiresAt, before)).returning({ id: r.id }),
      this._db.delete(ca).where(lt(ca.expiresAt, before)).returning({ id: ca.id }),
    ])
    return access.length + refresh.length + assertions.length
  }
  /**
   * Agent apps registered before `before` that no one ever approved and that
   * hold no refresh token: anyone may register one, and one no person
   * consented to can get no token. Its other rows go with it.
   */
  async purgeUnusedOAuthClients(before: string): Promise<number> {
    // Auth tables, absent from a schema with app tables only.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const schema = this._schema as any
    const { oauthClient: client, oauthConsent: consent, oauthRefreshToken: refresh } = schema
    if (!client || !consent || !refresh) return 0
    const rows = await this._db
      .delete(client)
      .where(
        and(
          lt(client.createdAt, before),
          sql`not exists (select 1 from ${consent} where ${consent.clientId} = ${client.clientId})`,
          sql`not exists (select 1 from ${refresh} where ${refresh.clientId} = ${client.clientId})`,
        ),
      )
      .returning({ id: client.id })
    return rows.length
  }

  getReleaseVisit(userId: string): Promise<ReleaseVisitRow | null> {
    return this._notifications.getReleaseVisit(userId)
  }
  setReleaseVisit(userId: string, at: string, seenIds: string[]): Promise<ReleaseVisitRow> {
    return this._notifications.setReleaseVisit(userId, at, seenIds)
  }

  // Versions
  createVersion(data: CreateVersionData): Promise<WorkflowVersion> {
    return this._versions.create(data)
  }
  getWorkflowVersion(workflowId: string, id: string): Promise<WorkflowVersion | null> {
    return this._versions.getForWorkflow(workflowId, id)
  }
  getLatestGraph(workflowId: string): Promise<LatestGraph | null> {
    return this._versions.latestGraph(workflowId)
  }
  getLatestVersion(workflowId: string): Promise<WorkflowVersion | null> {
    return this._versions.getLatest(workflowId)
  }
  getVersionForRevert(workflowId: string, id: string): Promise<VersionForRevert | null> {
    return this._versions.getForRevert(workflowId, id)
  }
  saveVersion(save: VersionSave): Promise<VersionSaveOutcome> {
    return this._versionSaves.save(save)
  }
  listVersionsByWorkflow(
    workflowId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<WorkflowVersionListItem>> {
    return this._versions.listByWorkflow(workflowId, pagination)
  }
  setVersionLocked(
    versionId: string,
    workflowId: string,
    locked: boolean,
  ): Promise<VersionLockRecord | null> {
    return this._versions.setLocked(versionId, workflowId, locked)
  }
  getLatestVersionForSave(workflowId: string): Promise<LatestVersionForSave | null> {
    return this._versions.latestForSave(workflowId)
  }
  getNameSwitchRead(workflowId: string): Promise<NameSwitchRead | null> {
    return this._versions.nameSwitchRead(workflowId)
  }
  keepOlderNames(workflowId: string): Promise<void> {
    return this._versions.keepOlderNames(workflowId)
  }
  getVersionDeleteCheck(versionId: string, workflowId: string): Promise<VersionDeleteCheck | null> {
    return this._versions.deleteCheck(versionId, workflowId)
  }
  deleteVersionIfAllowed(
    versionId: string,
    workflowId: string,
    keep: number,
  ): Promise<number | null> {
    return this._versions.deleteIfAllowed(versionId, workflowId, keep)
  }

  // Connections
  createConnection(
    data: ConnectionWrite & { id: string; createdBy: string },
  ): Promise<ConnectionListRow | null> {
    return this._connections.create(data)
  }
  getConnectionPlace(id: string, organizationId: string): Promise<ConnectionPlace | null> {
    return this._connections.getPlace(id, organizationId)
  }

  getProviderConnectionById(id: string, organizationId?: string): Promise<Connection | null> {
    return this._connections.getById(id, organizationId)
  }
  getConnectionForDeploy(
    id: string,
    organizationId: string,
    projectId: string,
    workflowId: string,
  ): Promise<DeployConnection | null> {
    return this._connections.getForDeploy(id, organizationId, projectId, workflowId)
  }
  getConnectionDeployedWith(
    id: string | null,
    organizationId: string,
    workflowId: string,
  ): Promise<DeployedConnection | null> {
    return this._connections.getDeployedWith(id, organizationId, workflowId)
  }
  getLiveAccount(
    id: string | null,
    organizationId: string,
    workflowId: string,
  ): Promise<{ id: string; provider: string } | null> {
    return this._connections.getLiveAccount(id, organizationId, workflowId)
  }
  getTakedownTarget(
    connectionId: string,
    organizationId: string,
    workflowId: string,
  ): Promise<TakedownTarget | null> {
    return this._connections.getTakedownTarget(connectionId, organizationId, workflowId)
  }
  getLiveService(
    id: string | null,
    organizationId: string,
    workflowId: string,
  ): Promise<LiveService | null> {
    return this._connections.getLiveService(id, organizationId, workflowId)
  }
  getDeployConfigFor(
    id: string,
    organizationId: string,
    projectId: string,
    workflowId: string,
  ): Promise<DeployConfigLookup | null> {
    return this._connections.getDeployConfigFor(id, organizationId, projectId, workflowId)
  }
  listConnections(
    organizationId: string,
    options?: ConnectionListOptions,
  ): Promise<PaginatedResult<ConnectionListRow>> {
    return this._connections.list(organizationId, options)
  }
  listConnectionAccounts(
    organizationId: string,
    pagination?: PaginationParams,
    options?: { excludeProviders?: readonly string[] },
  ): Promise<PaginatedResult<ConnectionAccountRow>> {
    return this._connections.listAccounts(organizationId, pagination, options)
  }
  updateConnection(id: string, data: ConnectionUpdate): Promise<ConnectionListRow | null> {
    return this._connections.update(id, data)
  }
  connectionsDueForTokenCheck(
    provider: string,
    before: string,
    limit: number,
  ): Promise<Connection[]> {
    return this._connections.dueForCheck(provider, before, limit)
  }
  connectionsMissingFacts(
    limit: number,
    afterId?: string,
  ): Promise<Pick<Connection, 'id' | 'provider' | 'credentials'>[]> {
    return this._connections.missingFacts(limit, afterId)
  }
  storeConnectionFacts(rows: { id: string; facts: ConnectionFacts }[]): Promise<number> {
    return this._connections.storeFacts(rows)
  }
  recordConnectionTokenCheck(
    id: string,
    readCheckedAt: string | null,
    check: ConnectionTokenCheck,
  ): Promise<CheckedConnectionPlace | null> {
    return this._connections.recordTokenCheck(id, readCheckedAt, check)
  }
  notifyExpiringConnections(check: ExpiringConnectionsCheck): Promise<number> {
    return this._connections.notifyExpiring(check)
  }
  deleteConnection(
    id: string,
    organizationId: string,
    options?: { clearNotices?: string[]; leaveRunning?: { takenDownBy: string | null } },
  ): Promise<ConnectionDeleteOutcome> {
    return this._connections.delete(id, organizationId, options)
  }
  countStillDeployedOnConnection(id: string): Promise<number | null> {
    return this._connections.stillDeployedCount(id)
  }
  listCredentialsWhereDeployed(workflowId: string): Promise<string[]> {
    return this._connections.credentialsWhereDeployed(workflowId)
  }
  getProjectOwnedConnection(id: string, projectId: string): Promise<Connection | null> {
    return this._connections.getOwnedByProject(id, projectId)
  }

  // A project's accounts
  listProjectConnections(
    projectId: string,
    organizationId: string,
    viewer?: string,
  ): Promise<ProjectConnectionsRows | null> {
    return this._projectConnections.list(projectId, organizationId, viewer)
  }
  getProjectConnectionSummary(
    projectId: string,
    organizationId: string,
    workspaceId: string | null,
    viewer?: string,
  ): Promise<ProjectConnectionSummaryRow | null> {
    return this._projectConnections.summary(projectId, organizationId, workspaceId, viewer)
  }
  listAvailableProjectConnections(
    projectId: string,
    organizationId: string,
    viewer?: string,
  ): Promise<AvailableConnectionRow[]> {
    return this._projectConnections.available(projectId, organizationId, viewer)
  }
  addProjectConnections(input: {
    projectId: string
    organizationId: string
    connectionIds: string[]
    createdBy: string
  }): Promise<{
    added: { id: string; name: string }[]
    alreadyAdded: string[]
    defaultId: string | null
  }> {
    return this._projectConnections.add(input)
  }
  createProjectConnection(
    input: ProjectConnectionCreate,
  ): Promise<{ id: string; name: string; isDefault: boolean; workspaceName?: string } | null> {
    return this._projectConnections.create(input)
  }
  setProjectDefaultConnection(projectId: string, connectionId: string): Promise<string | null> {
    return this._projectConnections.setDefault(projectId, connectionId)
  }
  setWorkspaceConnection(input: {
    projectId: string
    workspaceId: string
    connectionId: string | null
    setBy: string
  }): Promise<WorkspaceConnectionChange> {
    return this._projectConnections.setWorkspaceConnection(input)
  }
  removeProjectConnection(
    projectId: string,
    connectionId: string,
    options?: { fixedProviders?: readonly string[]; clearNotices?: NoticesToClear },
  ): Promise<ProjectConnectionRemoval | null> {
    return this._projectConnections.remove(projectId, connectionId, options)
  }
  listLiveDeployments(workflowId: string): Promise<LiveDeploymentRow[]> {
    return this._projectConnections.liveDeployments(workflowId)
  }
  listDeployTargets(projectId: string, workspaceId: string | null): Promise<DeployTargetRow[]> {
    return this._projectConnections.deployTargets(projectId, workspaceId)
  }
  getChosenDeployProvider(projectId: string, workspaceId: string | null): Promise<string | null> {
    return this._projectConnections.chosenDeployProvider(projectId, workspaceId)
  }

  // Runs
  createRun(data: CreateRunData): Promise<WorkflowRun> {
    return this._runs.create(data)
  }
  createRunForInstance(data: CreateRunData): Promise<WorkflowRun | null> {
    return this._runs.createForInstance(data)
  }
  recordRunDelivery(delivery: RunDeliveryRecord): Promise<RunDeliveryOutcome> {
    return this._runDeliveries.record(delivery)
  }
  recordCallReport(report: CallReportRecord): Promise<CallReportOutcome> {
    return this._runDeliveries.recordCall(report)
  }
  markRunsNotHeardFrom(before: number, neverBefore: string, at: string): Promise<number> {
    return this._runDeliveries.markNotHeardFrom(before, neverBefore, at)
  }
  purgeRuns(before: string, limit: number, skip?: number): Promise<number> {
    return this._runDeliveries.purge(before, limit, skip)
  }
  getDeployedSnapshot(of: {
    workflowId: string
    connectionId: string
    versionId: string
    versionNumber: number
  }): Promise<string | null> {
    return this._runDeliveries.deployedSnapshot(of)
  }
  getRunFailure(
    runId: string,
    workflowId: string,
    organizationId: string,
  ): Promise<RunFailure | null> {
    return this._runs.getRunFailure(runId, workflowId, organizationId)
  }
  getRunOutcomes(
    refs: readonly { runId: string; workflowId: string; organizationId: string }[],
  ): Promise<Array<RunOutcome | null>> {
    return this._runs.getOutcomes(refs)
  }
  getWorkflowFailurePlaces(
    refs: readonly { workflowId: string; organizationId: string }[],
  ): Promise<Array<FailurePlace | null>> {
    return this._runs.getFailurePlaces(refs)
  }
  getWorkflowFailurePlace(
    workflowId: string,
    organizationId: string,
  ): Promise<FailurePlace | null> {
    return this._runs.getFailurePlace(workflowId, organizationId)
  }
  getRunDetail(runId: string, workflowId: string): Promise<RunDetail | null> {
    return this._runs.getDetail(runId, workflowId)
  }
  getRunStateWithSteps(
    runId: string,
    workflowId: string,
    seen?: RunStepsMark,
  ): Promise<RunStateWithSteps | null> {
    return this._runSteps.stateWithSteps(runId, workflowId, seen)
  }
  getRunPage(
    runId: string,
    workflowId: string,
    organizationId: string,
    projectId: string,
    options?: { httpOff?: boolean },
  ): Promise<RunPageRow | null> {
    return this._connections.getRunPage(runId, workflowId, organizationId, projectId, options)
  }

  getRunParams(
    runId: string,
    workflowId: string,
    connectionId?: string,
  ): Promise<{ params: string | null; contentType: string | null } | null> {
    return this._runs.getParams(runId, workflowId, connectionId)
  }
  getRunTracker(
    runId: string,
    workflowId: string,
    organizationId: string,
  ): Promise<RunTrackerTarget | null> {
    return this._connections.getRunTracker(runId, workflowId, organizationId)
  }
  getRunControl(
    runId: string,
    workflowId: string,
    organizationId: string,
  ): Promise<RunControlTarget | null> {
    return this._connections.getRunControl(runId, workflowId, organizationId)
  }
  listRunsByWorkflow(
    workflowId: string,
    pagination?: PaginationParams,
    filter?: RunsByWorkflowFilter,
  ): Promise<PaginatedResult<RunListRow>> {
    return this._runs.listByWorkflow(workflowId, pagination, filter)
  }
  recordRunControl(id: string, status: string, at: number): Promise<boolean> {
    return this._runs.control(id, status, at)
  }
  getRunStepExtras(
    stepId: string,
    runId: string,
    workflowId: string,
  ): Promise<RunStepExtras | null> {
    return this._runSteps.getExtras(stepId, runId, workflowId)
  }
  listRunSteps(runId: string, workflowId: string): Promise<RunStepListRow[]> {
    return this._runSteps.listByRun(runId, workflowId)
  }

  listWorkflowFiles(workflowId: string): Promise<WorkflowFile[]> {
    return this._workflowFiles.listByWorkflow(workflowId)
  }
  listWorkflowFileSummaries(workflowId: string): Promise<WorkflowFileSummary[]> {
    return this._workflowFiles.listSummariesByWorkflow(workflowId)
  }
  listWorkflowFilePathsUnder(workflowId: string, folder: string): Promise<{ path: string }[]> {
    return this._workflowFiles.listPathsUnder(workflowId, folder)
  }
  getWorkflowFile(workflowId: string, path: string): Promise<WorkflowFile | null> {
    return this._workflowFiles.getByPath(workflowId, path)
  }
  listWorkflowFileSources(
    workflowId: string,
    paths: readonly string[],
  ): Promise<{ path: string; source: string }[]> {
    return this._workflowFiles.listSources(workflowId, paths)
  }
  upsertWorkflowFile(data: UpsertWorkflowFileData): Promise<WorkflowFile> {
    return this._workflowFiles.upsert(data)
  }
  upsertWorkflowFiles(rows: UpsertWorkflowFileData[]): Promise<WorkflowFile[]> {
    return this._workflowFiles.upsertMany(rows)
  }
  getWorkflowFileHash(workflowId: string, path: string): Promise<string | null> {
    return this._workflowFiles.getHash(workflowId, path)
  }
  writeWorkflowFile(write: WorkflowFileWrite): Promise<WorkflowFileSummary | null> {
    return this._workflowFileWrites.write(write)
  }
  deleteWorkflowFile(removal: WorkflowFileRemoval): Promise<boolean> {
    return this._workflowFileWrites.remove(removal)
  }
  convertWorkflowHandlers(data: HandlerConversionWrite): Promise<WorkflowFileSummary[] | null> {
    return this._workflowFileWrites.convertHandlers(data)
  }

  // Test sessions
  async fingerprint(input: string): Promise<string> {
    if (this._crypto) return this._crypto.digest(input)
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
  }
  listTestDatabaseNames(workflowId: string): Promise<string[]> {
    return this._testDatabases.names(workflowId)
  }
  getTestDatabases(workflowId: string): Promise<Record<string, string>> {
    return this._testDatabases.connections(workflowId)
  }
  setTestDatabase(data: TestDatabaseWrite): Promise<void> {
    return this._testDatabases.set(data)
  }
  removeTestDatabase(workflowId: string, binding: string): Promise<boolean> {
    return this._testDatabases.remove(workflowId, binding)
  }
  reserveTestSession(
    data: ReserveTestSessionData,
    limits: ReserveTestSessionLimits,
  ): Promise<TestSession | null> {
    return this._testSessions.reserve(data, limits)
  }
  activateTestSession(
    id: string,
    userId: string,
    processId: string | null,
    port: number | null,
    cutoffs: TestSessionCutoffs,
  ): Promise<TestSession | null> {
    return this._testSessions.activate(id, userId, processId, port, cutoffs)
  }
  getOwnedTestSession(
    id: string,
    userId: string,
    projectId: string,
    cutoffs: TestSessionCutoffs,
    workspaceId?: string,
    options?: { toStop?: boolean },
  ): Promise<OwnedTestSession | null> {
    return this._testSessions.getOwned(id, userId, projectId, cutoffs, workspaceId, options)
  }
  getLiveTestSessionForWorkflow(
    workflowId: string,
    userId: string,
    cutoffs: TestSessionCutoffs,
  ): Promise<TestSession | null> {
    return this._testSessions.getLiveForWorkflow(workflowId, userId, cutoffs)
  }
  getTestSessionUsage(
    projectId: string,
    userId: string,
    quotaWindowStart: string,
  ): Promise<TestSessionUsage> {
    return this._testSessions.usage(projectId, userId, quotaWindowStart)
  }
  useTestSession(
    id: string,
    userId: string,
    projectId: string,
    cutoffs: TestSessionCutoffs,
    workspaceId?: string,
  ): Promise<TestSession | null> {
    return this._testSessions.use(id, userId, projectId, cutoffs, workspaceId)
  }
  touchTestSession(id: string, userId: string, cutoffs: TestSessionCutoffs): Promise<boolean> {
    return this._testSessions.touch(id, userId, cutoffs)
  }
  setTestSessionSchedules(
    id: string,
    userId: string,
    until: number | null,
    cutoffs: TestSessionCutoffs,
  ): Promise<TestSession | null> {
    return this._testSessions.setSchedules(id, userId, until, cutoffs)
  }
  markTestSessionStopped(
    id: string,
    status: Extract<TestSessionStatus, 'stopped' | 'failed'>,
    options?: { userId?: string; error?: string },
  ): Promise<boolean> {
    return this._testSessions.markStopped(id, status, options)
  }
  releaseTestSession(id: string): Promise<boolean> {
    return this._testSessions.release(id)
  }
  listExpiredTestSessions(
    cutoffs: TestSessionCutoffs,
    limit: number,
    userId?: string,
  ): Promise<ExpiringTestSession[]> {
    return this._testSessions.listExpired(cutoffs, limit, userId)
  }
  listUnfinishedTestSessionsForWorkflow(workflowId: string): Promise<TestSession[]> {
    return this._testSessions.listUnfinishedForWorkflow(workflowId)
  }
  listTestSessionsInTheWay(userId: string, keep: number): Promise<TestSession[]> {
    return this._testSessions.listInTheWay(userId, keep)
  }
  markTestSessionRuntimeAbandoned(
    runtime: TestSession['runtime'],
    error: string,
    reservedBefore?: string,
  ): Promise<TestSession[]> {
    return this._testSessions.markRuntimeAbandoned(runtime, error, reservedBefore)
  }

  /** The role table over this adapter's tables, for listings keyed on workflows. */
  private _roles(): RoleFields {
    return new RoleFields(this._tables)
  }

  async listRecentRunsByProject(
    projectId: string,
    pagination?: PaginationParams,
    visibleTo?: string,
  ): Promise<PaginatedResult<RunListRow>> {
    const limit = clampLimit(pagination?.limit)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = this._schema.workflows as any
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = this._schema.workflowRuns as any

    const conditions = [eq(w.projectId, projectId)]
    if (visibleTo) {
      conditions.push(
        this._roles().workflowVisible(visibleTo, sql.raw('"workflows"."workspace_id"')),
      )
    }
    const cursor = pagination?.cursor ? decodeCursor(pagination.cursor) : null
    if (cursor) {
      conditions.push(
        or(
          lt(r.createdAt, cursor.timestamp),
          and(eq(r.createdAt, cursor.timestamp), lt(r.id, cursor.id)),
        )!,
      )
    }

    const rows = await this._db
      .select({
        id: r.id,
        workflowId: r.workflowId,
        versionId: r.versionId,
        versionNumber: r.versionNumber,
        status: r.status,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      })
      .from(r)
      .innerJoin(
        w,
        joinsNewestOf(this._dialect, {
          child: r,
          alias: 'rnw',
          parentKey: 'workflowId',
          parentId: w.id,
          take: limit + 1,
          cursor,
        }),
      )
      .where(and(...conditions))
      .orderBy(desc(r.createdAt), desc(r.id))
      .limit(limit + 1)

    return paginateResults(rows, limit, (row) => row.createdAt)
  }

  // Deployments
  createDeployment(data: {
    id: string
    workflowId: string
    versionId: string
    versionNumber: number
    connectionId: string
    serviceName: string
    serviceUrl?: string
    deployedName?: string
    status: string
    error?: string
    configSnapshot?: string
    createdBy?: string
    libraryVersions?: DeploymentLibraryVersion[]
  }): Promise<Deployment> {
    return this._deployments.create(data)
  }
  startDeployment(data: StartDeploymentData, staleBefore: string): Promise<StartDeploymentResult> {
    return this._deployments.start(data, staleBefore)
  }
  markDeploymentUploading(id: string): Promise<boolean> {
    return this._deployments.markUploading(id)
  }
  settleDeployment(id: string, outcome: SettleDeploymentData): Promise<void> {
    return this._deployments.settle(id, outcome)
  }
  requestDeploymentCancel(
    workflowId: string,
    id: string,
    userId: string | null,
  ): Promise<CancelDeploymentAnswer> {
    return this._deployments.requestCancel(workflowId, id, userId)
  }
  readDeploymentStatus(id: string): Promise<string | null> {
    return this._deployments.readStatus(id)
  }
  readDeploymentInFlight(workflowId: string): Promise<DeploymentInFlightRow | null> {
    return this._deployments.readInFlight(workflowId)
  }
  hasLockedLiveVersion(workflowId: string): Promise<boolean> {
    return this._workflows.hasLockedLiveVersion(workflowId)
  }
  listDeploymentsByWorkflow(
    workflowId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<DeploymentListItem>> {
    return this._deployments.listByWorkflow(workflowId, pagination)
  }

  listRecentDeploymentsByProject(
    projectId: string,
    pagination?: PaginationParams,
    visibleTo?: string,
    workspaceId?: string,
  ): Promise<PaginatedResult<DeploymentListItem>> {
    return this._deployments.listByProject(projectId, pagination, {
      workspaceId,
      visible: visibleTo
        ? (workspace) => this._roles().workflowVisible(visibleTo, workspace)
        : undefined,
    })
  }

  takeDownDeploymentsOnConnection(
    workflowId: string,
    connectionId: string,
    before: string,
    takenDownBy: string | null,
    options?: { left?: boolean },
  ): Promise<boolean> {
    return this._deployments.takeDownOnConnection(
      workflowId,
      connectionId,
      before,
      takenDownBy,
      options,
    )
  }

  // Deployment Configs
  getDeploymentConfig(workflowId: string, connectionId: string): Promise<DeploymentConfig | null> {
    return this._deploymentConfigs.get(workflowId, connectionId)
  }
  upsertDeploymentConfig(data: {
    id: string
    workflowId: string
    connectionId: string
    provider: string
    config: string
    updatedBy?: string
    replaces?: string | null
  }): Promise<boolean> {
    return this._deploymentConfigs.upsert(data)
  }
  listDeploymentConfigsByWorkflow(workflowId: string): Promise<DeploymentConfig[]> {
    return this._deploymentConfigs.listByWorkflow(workflowId)
  }
  hasDeploySettingList(workflowId: string, keys: readonly string[]): Promise<boolean> {
    return this._deploymentConfigs.hasListSetting(workflowId, keys)
  }

  // API Keys
  createApiKey(data: CreateApiKeyData): Promise<ApiKey | null> {
    return this._apiKeys.create(data)
  }
  getApiKeyAuthByHash(keyHash: string): Promise<ApiKeyAuth | null> {
    return this._apiKeys.getAuthByHash(keyHash)
  }
  getApiKeyAuthByOAuthGrant(id: string, clientId: string): Promise<ApiKeyAuth | null> {
    return this._apiKeys.getAuthByOAuthGrant(id, clientId)
  }
  findPendingOAuthGrant(sessionId: string, withinMs: number): Promise<PendingOAuthGrant | null> {
    return this._apiKeys.findPendingOAuthGrant(sessionId, withinMs)
  }
  keyPlaces(
    organizationId: string,
    projectIds: string[],
    workspaceIds: string[],
  ): Promise<KeyPlace[]> {
    return this._apiKeys.keyPlaces(organizationId, projectIds, workspaceIds)
  }
  keyReach(
    organizationId: string,
    projectIds: string[],
    workspaceIds: string[],
  ): Promise<KeyReachRow[]> {
    return this._apiKeys.keyReach(organizationId, projectIds, workspaceIds)
  }
  claimLiveOAuthGrant(id: string, userId: string): Promise<boolean> {
    return this._apiKeys.claimLiveOAuthGrant(id, userId)
  }
  getLiveOAuthGrant(
    userId: string,
    clientId: string,
    organizationId: string,
  ): Promise<LiveOAuthGrant | null> {
    return this._apiKeys.liveOAuthGrant(userId, clientId, organizationId)
  }
  revokeOtherOAuthGrants(
    userId: string,
    clientId: string,
    keepId: string,
  ): Promise<(RevokedApiKey & { organizationId: string })[]> {
    return this._apiKeys.revokeOtherOAuthGrants(userId, clientId, keepId)
  }
  listApiKeysByProject(
    organizationId: string,
    projectId: string,
    visibleTo?: string,
    fullReach = false,
    now?: string,
  ): Promise<ApiKeyScopedRows> {
    return this._apiKeys.listByProject(organizationId, projectId, visibleTo, fullReach, now)
  }
  listApiKeysByOrganization(
    organizationId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<ApiKeyListItem>> {
    return this._apiKeys.listByOrganization(organizationId, pagination)
  }
  countApiKeysByWorkspace(projectId: string, viewerId: string): Promise<WorkspaceKeyCount[]> {
    return this._apiKeys.countByWorkspace(projectId, viewerId)
  }
  listApiKeysByWorkspace(
    workspaceId: string,
    now: string,
    fullReach = false,
  ): Promise<ApiKeyScopedRows> {
    return this._apiKeys.listByWorkspace(workspaceId, now, fullReach)
  }
  updateApiKeyLastUsed(id: string, lastUsedAt: string, unlessSince: string): Promise<void> {
    return this._apiKeys.updateLastUsed(id, lastUsedAt, unlessSince)
  }
  revokeApiKey(id: string, target: ApiKeyTarget): Promise<RevokedApiKey | null> {
    return this._apiKeys.revoke(id, target)
  }
  getHeldApiKey(id: string, target: ApiKeyTarget, actsFor?: string): Promise<HeldApiKey | null> {
    return this._keyChanges.held(id, target, actsFor)
  }
  editApiKey(held: HeldApiKey, target: ApiKeyTarget, edit: KeyEdit): Promise<boolean> {
    return this._keyChanges.edit(held, target, edit)
  }
  replaceApiKeySecret(
    held: HeldApiKey,
    target: ApiKeyTarget,
    next: KeyReplacement,
  ): Promise<boolean> {
    return this._keyChanges.replaceSecret(held, target, next)
  }
  /** Per-consumer revoke: one project or workspace drops its own slice of a shared key. */
  revokeApiKeyScope(target: ApiKeyScopeTarget): Promise<RevokedApiKey | null> {
    return this._apiKeys.revokeScope(target)
  }

  // Env Vars
  createEnvVar(data: {
    id: string
    place: VariablePlace
    createdBy: string
    name: string
    value: string
    isSecret: boolean
  }): Promise<ShownEnvVar | null> {
    return this._envVars.create(data)
  }
  listEnvVarsByOrganization(
    organizationId: string,
    pagination?: PaginationParams,
    visibleTo?: string,
    options?: { seeAll?: boolean },
  ): Promise<PaginatedResult<OrgEnvVar>> {
    return this._envVars.listByOrganization(organizationId, pagination, visibleTo, options)
  }
  listEnvVarsByProject(
    organizationId: string,
    projectId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<ShownEnvVar>> {
    return this._envVars.listByProject(organizationId, projectId, pagination)
  }
  listEnvVarsByWorkspace(
    organizationId: string,
    projectId: string,
    workspaceId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<ShownEnvVar>> {
    return this._envVars.listByWorkspace(organizationId, projectId, workspaceId, pagination)
  }
  listResolvedVariablesForProject(
    organizationId: string,
    projectId: string,
    visibleTo?: string,
  ): Promise<ResolvedProjectVariable[]> {
    return this._envVars.listResolvedForProject(organizationId, projectId, visibleTo)
  }
  listResolvedVariablesForWorkspace(
    organizationId: string,
    projectId: string,
    workspaceId: string,
  ): Promise<ResolvedWorkspaceVariable[]> {
    return this._envVars.listResolvedForWorkspace(organizationId, projectId, workspaceId)
  }
  updateEnvVar(
    id: string,
    place: VariablePlace,
    data: { name?: string; value?: string; isSecret?: boolean; allPlaces?: true },
  ): Promise<ShownEnvVar | null> {
    return this._envVars.update(id, place, data)
  }
  createEnvVarWithReach(
    data: Parameters<EnvVarsAdapter['createWithReach']>[0],
    placeIds: string[],
  ) {
    return this._envVars.createWithReach(data, placeIds)
  }
  updateEnvVarWithReach(
    id: string,
    place: VariablePlace,
    data: { name?: string; value?: string; isSecret?: boolean },
    placeIds: string[],
  ) {
    return this._envVars.updateWithReach(id, place, data, placeIds)
  }
  deleteEnvVar(id: string, place: VariablePlace): Promise<string | null> {
    return this._envVars.delete(id, place)
  }
  isSecretVariableAt(id: string, place: VariablePlace): Promise<boolean> {
    return this._envVars.isSecretAt(id, place)
  }

  async decodeWorkflowEnvVars(workflow: Workflow): Promise<WorkflowEnvVar[]> {
    if (!workflow.envVars) return []
    try {
      const vars = JSON.parse(workflow.envVars) as WorkflowEnvVar[]
      if (!this._crypto) return vars
      return Promise.all(
        vars.map(async (v) => {
          if (!v.isSecret) return v
          try {
            return { ...v, value: await this._crypto!.decrypt(v.value) }
          } catch {
            return v
          }
        }),
      )
    } catch {
      return []
    }
  }

  /** A workflow's own variables as its column holds them: secret values encrypted. */
  private async storedEnvVars(vars: WorkflowEnvVar[]): Promise<string> {
    const crypto = this._crypto
    if (!crypto) return JSON.stringify(vars)
    return JSON.stringify(
      await Promise.all(
        vars.map(async (v) => (v.isSecret ? { ...v, value: await crypto.encrypt(v.value) } : v)),
      ),
    )
  }

  findEnvVarsByNames(
    organizationId: string,
    names: readonly string[],
    projectId?: string | null,
    workspaceId?: string | null,
  ): Promise<EnvVar[]> {
    return this._envVars.findByNames(organizationId, names, projectId, workspaceId)
  }

  // Installed Nodes (Marketplace)
  installNode(data: {
    id: string
    organizationId: string
    nodeId: string
    version: string
    bundle: string
    installedBy: string
  }): Promise<InstalledNodeRow | null> {
    return this._installedNodes.install(data)
  }
  uninstallNode(
    organizationId: string,
    nodeId: string,
  ): Promise<{ version: string; name: string | null } | null> {
    return this._installedNodes.uninstall(organizationId, nodeId)
  }
  listNodeUsage(organizationId: string, counted?: boolean): Promise<NodeUsage[]> {
    return this._installedNodes.usage(organizationId, counted)
  }
  listInstalledNodes(
    organizationId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<InstalledNodeRow>> {
    return this._installedNodes.listByOrganization(organizationId, pagination)
  }
  listInstalledNodeBundles(
    organizationId: string,
    nodeIds?: readonly string[],
  ): Promise<InstalledNodeBundle[]> {
    return this._installedNodes.listBundles(organizationId, nodeIds)
  }
  listInstalledNodeIds(organizationId: string, nodeIds: readonly string[]): Promise<string[]> {
    return this._installedNodes.installedIds(organizationId, nodeIds)
  }
  getInstalledNodeVersion(organizationId: string, nodeId: string): Promise<string | null> {
    return this._installedNodes.installedVersion(organizationId, nodeId)
  }
  updateInstalledNodeBundle(
    organizationId: string,
    nodeId: string,
    data: { version: string; bundle: string },
  ): Promise<InstalledNodeRow | null> {
    return this._installedNodes.updateBundle(organizationId, nodeId, data)
  }

  // Uploaded images
  insertImage(row: ImageInsert): Promise<void> {
    return this._images.insertImage(row)
  }
  insertImages(rows: ImageInsert[]): Promise<void> {
    return this._images.insertImages(rows)
  }
  setImageData(id: string, data: Uint8Array): Promise<void> {
    return this._images.setImageData(id, data)
  }
  getImageData(id: string): Promise<Uint8Array | null> {
    return this._images.getImageData(id)
  }
  getImage(id: string): Promise<ServableImage | null> {
    return this._images.getImage(id)
  }
  setOwnerImage(owner: ImageOwner, imageId: string): Promise<{ set: boolean; others: string[] }> {
    return this._images.setOwnerImage(owner, imageId)
  }
  clearOwnerImage(owner: ImageOwner): Promise<string[]> {
    return this._images.clearOwnerImage(owner)
  }
  claimOwnerImages(owner: ImageOwner, at: string): Promise<string[]> {
    return this._images.claimOwnerImages(owner, at)
  }
  listUnreferencedImages(before: string, limit: number): Promise<string[]> {
    return this._images.listUnreferencedImages(before, limit)
  }
  claimImages(ids: string[], at: string): Promise<string[]> {
    return this._images.claimImages(ids, at)
  }
  deleteImages(ids: string[]): Promise<void> {
    return this._images.deleteImages(ids)
  }
  existingImages(ids: string[]): Promise<string[]> {
    return this._images.existingImages(ids)
  }
  listInlineImages(limit: number): Promise<InlineImageRow[]> {
    return this._images.listInlineImages(limit)
  }
  replaceInlineImages(
    moved: { owner: ImageOwner; imageId: string }[],
    cleared: ImageOwner[],
  ): Promise<void> {
    return this._images.replaceInlineImages(moved, cleared)
  }
  clearRemoteImages(): Promise<void> {
    return this._images.clearRemoteImages()
  }

  // Library
  getLibraryItemForUser(userId: string, itemId: string): Promise<LibraryItemAccess | null> {
    return this._libraryItems.getForUser(userId, itemId)
  }
  createLibraryItem(data: CreateLibraryItemData, maxPerOwner: number): Promise<LibraryItem | null> {
    return this._libraryItems.create(data, maxPerOwner)
  }
  updateLibraryItem(
    userId: string,
    itemId: string,
    changes: UpdateLibraryItemData,
  ): Promise<LibraryItemUpdateOutcome> {
    return this._libraryItems.update(userId, itemId, changes)
  }
  deleteLibraryItemIfUnused(itemId: string): Promise<boolean> {
    return this._libraryItems.deleteIfUnused(itemId)
  }
  moveLibraryItemToProject(
    itemId: string,
    workspaceId: string,
    maxPerOwner: number,
  ): Promise<LibraryMoveOutcome> {
    return this._libraryItems.moveToProject(itemId, workspaceId, maxPerOwner)
  }
  getLibrarySummary(scope: LibrarySummaryScope): Promise<LibrarySummary> {
    return this._libraryItems.summary(scope)
  }
  listLibraryFiles(itemId: string): Promise<LibraryFile[]> {
    return this._libraryFiles.list(itemId)
  }
  listLibraryFileSummaries(itemId: string): Promise<LibraryFileSummary[]> {
    return this._libraryFiles.listSummaries(itemId)
  }
  getLibraryFile(itemId: string, path: string): Promise<LibraryFile | null> {
    return this._libraryFiles.get(itemId, path)
  }
  writeLibraryFile(write: LibraryFileWrite): Promise<LibraryFileSummary | null> {
    return this._libraryFileWrites.write(write)
  }
  deleteLibraryFile(removal: LibraryFileRemoval): Promise<boolean> {
    return this._libraryFileWrites.remove(removal)
  }
  getLibraryTree(itemId: string, kind: LibraryKind): Promise<LibraryTreeFile[]> {
    return this._libraryVersions.tree(itemId, kind)
  }
  getLibraryOwnerTree(scope: LibraryOwnerScope): Promise<LibraryOwnerTree> {
    return this._libraryVersions.ownerTree(scope)
  }
  getLibraryItemSources(itemId: string): Promise<LibraryItemSources> {
    return this._libraryVersions.sources(itemId)
  }
  libraryVersionExists(itemId: string, version: string): Promise<boolean> {
    return this._libraryVersions.exists(itemId, version)
  }
  getLibraryVersionFile(
    itemId: string,
    version: string,
    path: string,
  ): Promise<(LibraryVersionFile & { publishedAt: string }) | null> {
    return this._libraryVersions.file(itemId, version, path)
  }
  listLibraryVersions(itemId: string): Promise<LibraryVersionListItem[]> {
    return this._libraryVersions.list(itemId)
  }
  getLibraryVersion(itemId: string, version: string): Promise<LibraryVersionDetail | null> {
    return this._libraryVersions.get(itemId, version)
  }
  listLibraryVersionImports(itemId: string): Promise<LibraryVersionImports[]> {
    return this._libraryVersions.versionImports(itemId)
  }
  resolveLibraryModules(
    place: { projectId: string; workspaceId: string | null; consumerItemId?: string },
    slugs: string[],
  ): Promise<LibraryResolvedModule[]> {
    return this._libraryUsages.resolve(place, slugs)
  }
  publishLibraryVersion(
    data: PublishLibraryVersionData,
    keep: number,
  ): Promise<PublishLibraryVersionOutcome> {
    return this._libraryVersions.publish(data, keep)
  }
  restoreLibraryVersion(data: RestoreLibraryVersionData): Promise<boolean> {
    return this._libraryVersions.restore(data)
  }
  rewriteLibraryUsages(place: LibraryConsumerPlace, slugs: string[]): Promise<void> {
    return this._libraryUsages.rewrite(place, slugs)
  }
  resolveLibraryBundle(
    roots: LibraryBundleRoots,
    limits: LibraryBundleLimits,
  ): Promise<LibraryBundle> {
    return this._libraryBundle.resolve(roots, limits)
  }
  listWorkflowCustomNodes(
    workflowId: string,
    reach: WorkflowCustomNodeReach,
  ): Promise<WorkflowCustomNode[]> {
    return this._libraryCustomNodes.forWorkflow(workflowId, reach)
  }
  listWorkflowCustomNodeTemplates(
    workflowId: string,
    itemIds: string[],
    reach: WorkflowCustomNodeReach,
  ): Promise<WorkflowCustomNodeTemplate[]> {
    return this._libraryCustomNodes.templatesForWorkflow(workflowId, itemIds, reach)
  }
  getLibraryUsages(userId: string, itemId: string): Promise<LibraryUsages> {
    return this._libraryUsages.usages(userId, itemId)
  }
  getLibraryConsumers(userId: string, itemId: string): Promise<LibraryConsumers> {
    return this._libraryUsages.consumers(userId, itemId)
  }
}
