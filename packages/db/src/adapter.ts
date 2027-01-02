import type { NoticesToClear } from './adapters/notice-clearing.js'
import type { AccountPageReads } from './account-page-types.js'
import type { ItemPageReads } from './item-page-types.js'
import type { KeyListReads } from './key-list-types.js'
import type {
  AssistantActionStore,
  AssistantChatStore,
  AssistantMentionStore,
  AssistantSettingsStore,
  AssistantProposalStore,
  AssistantUndoStore,
  AssistantUsageStore,
} from './assistant-types.js'
import type { AlertStore, NotificationChannelStore } from './notification-channel-types.js'
import type { ConnectedAppReads } from './connected-app-types.js'
import type { MemberListReads } from './member-list-types.js'
import type { OrgHomeReads } from './org-home-types.js'
import type { PickerReads } from './picker-types.js'
import type { PlacePageReads } from './place-page-types.js'
import type {
  CancelDeploymentAnswer,
  SettleDeploymentData,
  StartDeploymentData,
  StartDeploymentResult,
} from './deployment-status.js'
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
} from './library-types.js'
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
  DeployConnection,
  ConnectionListOptions,
  ConnectionAccountRow,
  ConnectionListRow,
  ConnectionPlace,
  CheckedConnectionPlace,
  ConnectionTokenCheck,
  ConnectionUpdate,
  ConnectionFacts,
  ConnectionWrite,
  ExpiringConnectionsCheck,
  AvailableConnectionRow,
  DeployTargetRow,
  LiveDeploymentRow,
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
  Deployment,
  DeploymentConfig,
  TestDatabaseWrite,
  ApiKey,
  EnvVar,
  Project,
  ProjectRecordRow,
  WorkspaceRecordRow,
  InstalledNodeRow,
  InstalledNodeBundle,
  CreateVersionData,
  VersionLockRecord,
  MovedWorkflow,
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
  OrgEnvVar,
  ShownEnvVar,
  ResolvedProjectVariable,
  ResolvedWorkspaceVariable,
  VariablePlace,
  Workspace,
  WorkspaceOverview,
  WorkspaceIds,
  WorkspaceRef,
  WorkspaceInProjectRef,
  KeyWorkspaceRef,
  KeyProjectHold,
  ProjectRef,
  ProjectListItem,
  ProjectLocks,
  WorkspaceLocks,
  LockRow,
  SharingRow,
  SharedWorkflowRow,
  SharedWorkflowFilter,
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
  ImageInsert,
  ImageOwner,
  InlineImageRow,
  ServableImage,
} from './types.js'
import type { PaginationParams, PaginatedResult } from './pagination.js'

/**
 * A workflow on a list, with its deploy and run status: the columns a list
 * shows. Its variables, trigger code, dependencies and deploy config are not
 * read for it.
 */
export interface WorkflowWithStatus extends Pick<
  Workflow,
  | 'id'
  | 'projectId'
  | 'workspaceId'
  | 'name'
  | 'description'
  | 'kind'
  | 'currentVersionId'
  | 'sharedBy'
  | 'sharedAt'
  | 'createdAt'
  | 'updatedAt'
> {
  /** 'success' while live on any account; else the newest deploy's status, null for drafts. */
  deployStatus: string | null
  /** The newest deploy still live: its version, and its number (null when live nowhere). */
  deployVersionId: string | null
  deployedVersion: number | null
  /** Who shared it to the project, while they are in its organization. */
  sharedByName: string | null
  lastRunStatus: string | null
  lastRunAt: string | null
  /** The statuses of the last ten finished runs, newest first. */
  recentRunStatuses: string[]
}

export interface WorkflowListFilter {
  workspaceId?: string
  kind?: 'workflow' | 'script'
  /** Without a workspace: only workflows in workspaces this person can open. */
  visibleTo?: string
}

export interface WorkflowEnvVar {
  name: string
  value: string
  isSecret: boolean
}

/** The fields a workflow update may set. */
export interface WorkflowUpdate {
  name?: string
  description?: string
  currentVersionId?: string | null
  /** The variables column as stored; `envVarList` is the way to set them from a request. */
  envVars?: string | null
  /** The workflow's own variables: stored with secret values encrypted, in place of `envVars`. */
  envVarList?: WorkflowEnvVar[]
  triggerCode?: string | null
  dependencies?: string | null
  deployConfig?: string | null
}

export interface ResolvedEnvVar {
  value: string | undefined
  isSecret: boolean
}

export interface DatabaseAdapter
  extends
    AccountPageReads,
    ConnectedAppReads,
    ItemPageReads,
    KeyListReads,
    MemberListReads,
    OrgHomeReads,
    PickerReads,
    PlacePageReads {
  // Membership and scope — each a single JOIN; a row the caller may not open
  // reads as null, exactly like one that does not exist.
  getOrganizationIfMember(
    userId: string,
    ref: { id: string } | { slug: string },
  ): Promise<({ id: string; slug: string; name: string } & MemberRole) | null>
  /**
   * The project if the caller can open it, with their membership rows; with
   * `workspace`, null unless that workspace is the project's and theirs to open.
   */
  getProjectIfMember(
    userId: string,
    ref: ProjectRef,
    workspace?: WorkspaceInProjectRef,
  ): Promise<ProjectAccess | null>
  /** A workspace the caller can open: by id, by its URL's slugs, or (a workspace key) by slug among the key's own. */
  getWorkspaceIfMember(
    userId: string,
    ref: WorkspaceRef | KeyWorkspaceRef,
  ): Promise<WorkspaceAccess | null>
  /** A workspace of a project, by id or slug, with no visibility check (a key's project pin). */
  getWorkspaceInProject(projectId: string, ref: WorkspaceInProjectRef): Promise<WorkspaceIds | null>
  /** The workflow with the caller's rows in its workspace, if they can open that workspace. */
  getWorkflowForUser(userId: string, workflowId: string): Promise<WorkflowAccess | null>
  /**
   * {@link getProjectIfMember} and {@link getWorkflowForUser} as one statement:
   * the workflow if it is that project's and the caller can open both, and,
   * with `workspace`, only if that workspace is the project's and theirs to open.
   * A project key passes `heldTo`: the project must be one of the key's.
   */
  getWorkflowInProject(
    userId: string,
    workflowId: string,
    ref: ProjectRef,
    workspace?: WorkspaceInProjectRef,
    heldTo?: KeyProjectHold,
  ): Promise<WorkflowInProjectAccess | null>
  /**
   * The workflow a workspace key asks for, in one statement: it and the
   * workspace the key addresses are both among the key's workspaces, in one
   * project, and open to the key's creator.
   */
  getWorkflowForWorkspaceKey(
    userId: string,
    workflowId: string,
    workspaceIds: readonly string[],
    named: WorkspaceInProjectRef,
  ): Promise<WorkflowInProjectAccess | null>
  listOrganizationsForMember(userId: string): Promise<OrgListing[]>
  /** What `/{org}/{project}/{workspace}` names, with the rows the caller's roles come from. */
  getScopeBySlugs(userId: string, slugs: ScopeSlugs): Promise<ScopeRows | null>

  // Projects
  /** Creates the project and its Default workspace together: both rows, or neither. */
  createProject(data: {
    id: string
    organizationId: string
    name: string
    slug: string
    description?: string
    defaultWorkspaceId: string
    createdBy?: string | null
  }): Promise<{ project: Project; workspace: Workspace }>
  getProjectById(id: string): Promise<Project | null>
  /** Every project in the organization, seen or not: deleting the organization waits for them. */
  countProjectsInOrganization(organizationId: string): Promise<number>
  /** The projects the user can open, with workspaces, health and people as they may see them. */
  listProjectsByOrganization(
    organizationId: string,
    userId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<ProjectListItem>>
  /**
   * Moves the project, as one unit, if the mover runs the target organization
   * and the project is not locked (both checked in the statement): open invitations' places into it and grants
   * held by people outside the target go. Answers the `updated_at` stamp a
   * move writes; `getProjectMoveOutcome` afterwards says whether it moved,
   * and the stamp whether this call is what moved it — and a slug the target already uses
   * surfaces as `isUniqueViolation`.
   */
  moveProjectToOrganization(
    projectId: string,
    fromOrganizationId: string,
    toOrganizationId: string,
    moverId: string,
  ): Promise<string>
  /**
   * Where a move left the project, with both organizations' names and the
   * mover's role in the target (why a move that did not happen was refused) —
   * one statement.
   */
  getProjectMoveOutcome(
    id: string,
    fromOrganizationId: string,
    toOrganizationId: string,
    moverId: string,
  ): Promise<ProjectMoveOutcome | null>
  /** Updates only within the organization — null when no such row there. */
  updateProject(
    id: string,
    organizationId: string,
    data: { name?: string; slug?: string; description?: string },
  ): Promise<ProjectRecordRow | null>
  /**
   * Deletes only within the organization, and only while neither the project
   * nor any workspace in it is locked and none of its workflows is still
   * deployed (checked in the statement) — false otherwise; `getProjectLocks`
   * says which.
   */
  deleteProject(id: string, organizationId: string): Promise<boolean>
  /** Null when no such project in the organization. */
  getProjectLocks(id: string, organizationId: string): Promise<ProjectLocks | null>
  /**
   * Turns the project's deletion lock on or off. Turning on a lock that is
   * on keeps who set it and when; `changed` says whether it was flipped.
   * Null when no such project in the organization.
   */
  setProjectLock(
    id: string,
    organizationId: string,
    userId: string,
    locked: boolean,
  ): Promise<LockRow | null>

  // Workspaces
  /** The project's workspaces the user can open, with counts and people. */
  listWorkspacesByProject(
    projectId: string,
    userId: string,
    people?: WorkspacePeopleRead,
  ): Promise<WorkspaceOverview[]>
  /**
   * Null when nothing was written: the slug is taken in the project, or
   * one of `members` is not in the project's organization (both checked in
   * the insert itself). With `members`, they are written in the same unit.
   */
  createWorkspace(
    data: CreateWorkspaceData,
    members?: { userId: string; role: WorkspaceGrant }[],
  ): Promise<Workspace | null>
  getWorkspaceById(id: string): Promise<WorkspaceRecordRow | null>
  /** Null when gone, or when a given slug is a sibling's. */
  updateWorkspace(id: string, data: UpdateWorkspaceData): Promise<WorkspaceRecordRow | null>
  /**
   * False when it is the project's last workspace, it or its project is
   * locked, a workflow in it is still deployed (checked in the statement), or
   * it is gone; `getWorkspaceLocks` says which.
   */
  deleteWorkspaceUnlessBlocked(id: string): Promise<boolean>
  /** Null when no such workspace. */
  getWorkspaceLocks(id: string): Promise<WorkspaceLocks | null>
  /**
   * As `setProjectLock`, for a workspace: null when it is gone or its
   * project is locked (the project's lock decides for every workspace in it).
   */
  setWorkspaceLock(id: string, userId: string, locked: boolean): Promise<LockRow | null>
  /**
   * Moves workflows to another workspace of the same project, in one
   * statement that carries its own checks: the target is the source's
   * project's, and `movedBy` may edit there (Editor or Admin). Answers what
   * moved, each with the target's name; none when a check fails or no id is
   * in the source.
   */
  moveWorkflowsToWorkspace(
    fromWorkspaceId: string,
    toWorkspaceId: string,
    workflowIds: string[],
    movedBy: string,
  ): Promise<MovedWorkflow[]>
  /** `now` places `byHour`'s 24-hour window (tests pin it). */
  listWorkspaceRuns(
    workspaceId: string,
    filter: WorkspaceRunFilter,
    now?: Date,
  ): Promise<WorkspaceRunPage>
  /** Across the organization's workspaces the viewer can open. */

  // Access: people, grants and the access editor (B2). Reads are one
  // statement; a refusal is the statement's own WHERE matching nothing.
  /** Everyone in the organization and, for plain members, where they can work (in the viewer's projects). */
  listOrgMembers(
    organizationId: string,
    viewerId: string,
    options?: { seeAll?: boolean },
  ): Promise<OrgMemberRow[]>
  getPersonAccess(
    organizationId: string,
    userId: string,
    addToProjectSlug?: string,
  ): Promise<PersonAccessRows | null>
  /** One read of every check a write needs: which ids are the organization's, and one person's role in it. */
  checkInOrganization(
    organizationId: string,
    refs: { userId?: string; userIds?: string[]; projectIds?: string[]; workspaceIds?: string[] },
  ): Promise<InOrgCheck>
  /** False when no such member, or they are the only owner and `role` is not owner. */
  setOrgRole(organizationId: string, userId: string, role: string): Promise<boolean>
  /**
   * The org role and every project and workspace row of theirs in the
   * organization, replaced as one unit. A role change that would leave the
   * organization without an owner is refused and then nothing changes;
   * `getOrgRole` afterwards says whether it took.
   */
  saveAccess(
    organizationId: string,
    userId: string,
    grant: AccessGrantData,
    createdBy: string,
    caller: { callerIsOwner: boolean },
  ): Promise<void>
  /**
   * Removes them from the organization with every row of theirs and the
   * invitations they sent, and revokes the keys and agent apps they made
   * there for good, as one unit — unless they are its only owner, or an owner
   * and the caller is not, when nothing changes. Answers who this call removed
   * and from where, as the audit names them, and the keys it ended; on null,
   * `getOrgRole` says why.
   */
  removeOrgMember(
    organizationId: string,
    userId: string,
    caller: { callerIsOwner: boolean },
  ): Promise<RemovedMember | null>
  listWorkspacePeople(workspaceId: string): Promise<WorkspacePersonRow[]>
  listProjectMembers(projectId: string, viewerId: string): Promise<ProjectMemberRow[]>
  /** The rows behind one person's standing in a workspace; null for an unknown workspace. */
  getGrantRows(workspaceId: string, userId: string): Promise<GrantRows | null>
  /** Null when they are outside the org, already in, or the role is at or below what the project gives. */
  addWorkspaceMember(data: WorkspaceGrantData): Promise<NamedWorkspaceMember | null>
  /** A project-wide grant for someone in the org without one; null when refused (see `projectGrantRows`). */
  addProjectMember(data: ProjectGrantData): Promise<NamedProjectMember | null>
  /** One role in several of the project's workspaces; the grants written, with each workspace's name. */
  addWorkspaceGrants(data: {
    projectId: string
    workspaceIds: string[]
    userId: string
    role: WorkspaceGrant
    createdBy: string
  }): Promise<(NamedWorkspaceMember & { workspaceName: string })[]>
  /** Their org role and project grant, to say why a project add was refused. */
  projectGrantRows(
    projectId: string,
    userId: string,
    workspaceIds?: string[],
  ): Promise<ProjectGrantRows | null>
  /**
   * Null when there is no grant, or the role is at or below what the project
   * gives. `changed` is false when it already had that role.
   */
  setWorkspaceGrant(
    workspaceId: string,
    userId: string,
    role: WorkspaceGrant,
  ): Promise<(NamedWorkspaceMember & { changed: boolean }) | null>
  /** The removed grant's role and the person's name (their email when it is blank); null when there was none. */
  removeWorkspaceGrant(
    workspaceId: string,
    userId: string,
  ): Promise<{ role: string; personName: string | null } | null>
  getOrgRole(organizationId: string, userId: string): Promise<string | null>

  // Invitations (storage is better-auth's table; the lifecycle is this API's)
  /** One read of every check inviting needs: which ids are the organization's, which addresses are taken. */
  invitationChecks(
    organizationId: string,
    refs: {
      projectIds: string[]
      workspaceIds: string[]
      emails: string[]
      now: string
      inProject?: string
      /** Also read the words the emails share: who sends them, and the places they open. */
      wording?: {
        inviterId: string
        places: { projectId: string; workspaceId: string | null; role: string }[]
      }
    },
  ): Promise<InvitationChecks>
  /**
   * Writes the invitations with their places as one unit, and answers the
   * ids written. None is written once an address is in the organization;
   * an address with an open invitation stops them all (`pending: 'refuse'`,
   * the default) or only its own (`'skip'`).
   */
  createInvitations(
    invitations: CreateInvitationData[],
    options?: { now?: string; pending?: 'refuse' | 'skip' },
  ): Promise<string[]>
  /** Open, unexpired ones, with places in the projects the viewer can open. */
  listInvitations(organizationId: string, viewerId: string, now: string): Promise<InvitationRow[]>
  getInvitation(id: string): Promise<InvitationView | null>
  /**
   * The member row if absent, the places as grants, the status — one unit,
   * all of it conditional on the invitation being open and unexpired now.
   */
  acceptInvitation(data: AcceptInvitationData): Promise<void>
  setInvitationStatus(id: string, from: string, to: string): Promise<boolean>
  /** Cancels an open or declined invitation of the organization: its address, or null when there is none to cancel. */
  cancelInvitation(id: string, organizationId: string): Promise<string | null>
  /**
   * A fresh week for an open invitation of the organization, answered as its
   * email reads. Null when it is not the organization's, not pending, or was
   * sent more recently than `unlessExpiresAfter` allows.
   */
  resendInvitation(
    id: string,
    organizationId: string,
    expiresAt: string,
    unlessExpiresAfter: string,
  ): Promise<ResentInvitation | null>
  /** False when they already asked. */
  askForNewInvitation(id: string, at: string): Promise<boolean>
  listInvitationsForEmail(email: string, now: string): Promise<PendingInvitationRow[]>

  // Access requests (a Viewer's "Ask for edit access")
  getOwnAccessRequest(workspaceId: string, userId: string): Promise<AccessRequestRow | null>
  /**
   * The person's open request here, made now (`created`) or found (the
   * guard is in the insert); addressed to the workspace's first admin by
   * name. Null when there is no one to ask and nothing open.
   */
  createAccessRequest(data: {
    id: string
    workspaceId: string
    userId: string
    now: string
  }): Promise<{ request: AccessRequestRow; created: boolean } | null>
  /** The request with the asker's rows and the decider's own, in one read. */
  getAccessRequestForDecision(id: string, deciderId: string): Promise<AccessRequestDecision | null>
  /** Answers a pending request (and grants, when approving); whether this call decided it. */
  decideAccessRequest(data: {
    id: string
    status: 'approved' | 'declined'
    decidedBy: string
    now: string
    alreadyEditing: boolean
    grant: { workspaceId: string; userId: string } | null
  }): Promise<boolean>

  // Workflows
  /**
   * Into `workspaceId` when given (null when it is not the project's), else
   * into the project's oldest workspace.
   */
  createWorkflow(data: {
    id: string
    projectId: string
    workspaceId?: string | null
    createdBy: string
    name: string
    description?: string
    kind?: 'workflow' | 'script'
  }): Promise<Workflow | null>
  getWorkflowById(id: string): Promise<Workflow | null>
  /**
   * The columns a request's workflow scope leaves unread (variables, trigger
   * code, dependencies, legacy deploy config), by primary key.
   */
  getWorkflowBuildColumns(id: string): Promise<WorkflowBuildColumns | null>
  listWorkflowsWithStatus(
    projectId: string,
    pagination?: PaginationParams,
    filter?: WorkflowListFilter,
  ): Promise<PaginatedResult<WorkflowWithStatus>>
  /**
   * Writes the fields in one statement and answers the row as written. With
   * `guard`, only while the stored variables are still the text the caller
   * read. Null when nothing was written: the workflow is gone, or its
   * variables changed meanwhile.
   */
  updateWorkflow(
    id: string,
    data: WorkflowUpdate,
    guard?: { storedEnvVars: string | null },
  ): Promise<Workflow | null>
  /**
   * Deletes it unless a locked version is live on one of its accounts, or it is still deployed on any;
   * `missing` when it is gone.
   */
  deleteWorkflow(id: string): Promise<WorkflowDeleteOutcome>
  /** What a delete of it would be refused for, in one statement; null when it is gone. */
  getWorkflowDeleteBlock(id: string): Promise<'locked' | 'deployed' | 'none' | null>
  /**
   * Shares it to its project or stops, while it is still in `workspaceId` (the
   * one the caller was judged on); sharing again keeps the first sharer. Null
   * when it is gone or has moved.
   */
  setWorkflowShared(
    id: string,
    workspaceId: string,
    userId: string,
    shared: boolean,
  ): Promise<SharingRow | null>
  /**
   * Which of `names` (ids, or what a deployment is deployed as) a workflow may
   * not call: another workspace's that is not shared to its project, or
   * another project's (`unreachable`), and which are no workflow of the
   * organization at all (`unknown`). A name something within reach also
   * answers to is in neither. `self`: the names that are the workflow itself.
   */
  listUnreachableCallTargets(
    workflowId: string,
    organizationId: string,
    names: readonly string[],
  ): Promise<CallTargetsOutOfReach>
  /**
   * The workflows (`kind` 'workflow') or functions a workflow may call, for a
   * call node's picker: its own workspace's and those shared to its project,
   * never itself, each with where it comes from and the accounts it is live on.
   */
  listCallOptions(
    workflowId: string,
    organizationId: string,
    kind: 'workflow' | 'script',
  ): Promise<CallOptionRow[]>
  /** One call target as `listCallOptions` lists it: null when it is out of reach or of another kind. */
  getCallOption(
    workflowId: string,
    organizationId: string,
    kind: 'workflow' | 'script',
    id: string,
  ): Promise<CallOptionRow | null>
  /**
   * The picked call targets within the workflow's reach, each with its newest
   * successful deploy on `connectionId` (nulls when it isn't live there).
   */
  resolveCallTargets(
    workflowId: string,
    organizationId: string,
    connectionId: string,
    ids: readonly string[],
  ): Promise<ResolvedCallTargetRow[]>
  /**
   * For each of `ids` the workflow may call: what its current version's
   * Trigger node declares it takes. Out of reach, no workflow of the
   * organization, or (with `kind`) of another kind, it is left out.
   */
  listCallTargetInputs(
    workflowId: string,
    organizationId: string,
    ids: readonly string[],
    kind?: 'workflow' | 'script',
  ): Promise<CallTargetInputsRow[]>
  /** The picked call targets within reach that aren't live everywhere the workflow is. */
  listCallTargetsNotLive(
    workflowId: string,
    organizationId: string,
    ids: readonly string[],
  ): Promise<CallNotLiveRow[]>
  /**
   * Whether the workflow's project has an account of a provider other than
   * `providers` that no other project uses (that one, with `connectionId`).
   */
  hasAccountOutsideProviders(
    workflowId: string,
    providers: readonly string[],
    connectionId?: string,
  ): Promise<boolean>
  /** A project's shared workflows and functions, newest share first, in one statement. */
  listSharedWorkflows(
    filter: SharedWorkflowFilter,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<SharedWorkflowRow>>

  // Your account (B10): the person's own rows, across every organization
  /** Your account › Profile: the person and their organizations (role, visible projects, only owner). */
  getAccountProfile(userId: string): Promise<AccountProfileRow | null>
  /** Your account › Sign-in methods: the address and the linked providers. */
  getSignInLinks(userId: string): Promise<SignInLinksRow | null>
  /** Your account's second step: the authenticator app and passkeys. */
  getSecondStep(userId: string): Promise<SecondStepRow | null>
  /**
   * Marks the first-run screens (/welcome) done; answers when they were, the
   * first time's stamp on a repeat, or null for no such person.
   */
  completeOnboarding(userId: string, now?: Date): Promise<string | null>
  /**
   * Ends the first-run screens with the person's name, an organization they
   * own, a project and its Default workspace, as one unit and once: a repeat
   * (or someone in an organization by then) makes nothing. A taken
   * organization slug surfaces as `isUniqueViolation`, with nothing written.
   */
  createFirstPlace(data: FirstPlaceInsert, now?: Date): Promise<FirstPlaceResult>
  /** Every organization's slug that begins with `prefix`, to pick a free one. */
  listOrganizationSlugs(prefix: string): Promise<string[]>
  /** Whether the session has a second step to confirm with, and when it last confirmed; null for no such session. */
  getConfirmState(sessionId: string, userId: string): Promise<ConfirmStateRow | null>
  /** The session proved a second step; the person's wrong-code count starts over. */
  markSessionConfirmed(sessionId: string, userId: string, now?: Date): Promise<void>
  /**
   * Takes one guess before a code is checked; the `max`th in a row locks codes
   * for `lockMs`. Null when locked (or there is no authenticator): don't check.
   */
  reserveConfirmGuess(
    userId: string,
    max: number,
    lockMs: number,
    now?: Date,
  ): Promise<{ lockedUntil: string | null } | null>
  /** Whether the person has a passkey or an authenticator app. */
  hasSecondStep(userId: string): Promise<boolean>
  /** How many organizations the person owns, alone or with others. */
  countOwnedOrganizations(userId: string): Promise<number>
  /** The organizations the person is the only owner of, by name — what blocks deleting the account. */
  soleOwnedOrgNames(userId: string): Promise<string[]>
  /**
   * Makes the person an admin wherever they are an owner, right before their account is deleted. Changes
   * nothing when they are some organization's only owner, and answers those by name.
   */
  stepDownAsOwner(userId: string): Promise<string[]>
  /** Unexpired sessions, the current one first. */
  listAccountSessions(
    userId: string,
    currentSessionId: string,
    now?: Date,
  ): Promise<AccountSessionRow[]>
  /** Signs out one of the person's other sessions; false when none matches. */
  revokeAccountSession(
    userId: string,
    sessionId: string,
    currentSessionId: string,
  ): Promise<boolean>
  /** Signs out every other session of the person; how many went. */
  revokeOtherAccountSessions(userId: string, currentSessionId: string): Promise<number>
  /** Download JSON's rows: profile, linked providers, unexpired sessions and memberships with their grants. */
  exportAccount(
    userId: string,
    currentSessionId: string,
    now?: Date,
  ): Promise<AccountExportRow | null>

  // Audit log (B7)
  /** Answers, with `alerts`, the rows some switched-on channel of their organization takes. */
  insertAuditEvents(rows: AuditEventInsert[], alerts?: AuditAlertOptions): Promise<AuditAlertRow[]>
  /** An event about the person (a sign-in, B10 account events), one row per organization they are in, in one statement. */
  insertPersonAuditEvents(
    entry: PersonAuditInsert,
    alerts?: AuditAlertOptions,
  ): Promise<AuditAlertRow[]>
  /** A page of an organization's log, newest first, with the matching total — one statement. */
  listAuditEvents(filter: AuditListFilter, pagination?: PaginationParams): Promise<AuditEventPage>
  /**
   * Writes `attempt` and counts the actor's other attempts since `since` —
   * only `ofType`'s when given — in one statement (the lockout's reservation).
   */
  reserveAuditAttempt(
    attempt: AuditEventInsert,
    since: string,
    ofType?: AuditEventInsert['actorType'],
  ): Promise<FailureCount>
  deleteAuditEvent(id: string): Promise<void>
  /** Deletes rows older than `before`; how many went. */
  purgeAuditEvents(before: string): Promise<number>

  // Inbox (B8)
  /**
   * One row per recipient in one statement — those in the organization who
   * can see the place, minus the actor; a repeat is kept or folded. Answers
   * who was written to, with address and name, `count` 1 for a new row.
   */
  notify(entry: NotificationInsert): Promise<NotifiedRecipient[]>
  /** Deletes a group's rows in the organization (an answered ask, an undone decline). */
  clearNotifications(organizationId: string, groupKey: string): Promise<void>
  /** Warns live keys' creators before expiry, once per threshold, in one statement; rows written. */
  notifyExpiringKeys(check: ExpiringKeysCheck): Promise<number>
  /**
   * The org home's Failing now: a count and the first row, in one statement.
   * The organization is named by id or slug; null when there is none or the
   * viewer is not a member of it.
   */
  orgHomeSummary(
    ref: { id: string } | { slug: string },
    viewerId: string,
  ): Promise<OrgHomeSummary | null>
  /** The workspaces page's Project-wide cards, in one statement. */
  projectSummary(
    organizationId: string,
    projectId: string,
    now: string,
  ): Promise<ProjectSummary | null>
  /** A workspace's Overview: counts, failing items, recent runs and shares, one statement. */
  workspacePageOverview(workspaceId: string, now: Date): Promise<WorkspacePageOverview | null>
  /** A workflow's page summary: current version, deploys and runs, in one statement. */
  workflowPageSummary(workflowId: string, now: Date): Promise<WorkflowPageSummary | null>
  /** Workspace Settings' three tab pills, without opening a tab. */
  workspaceSettingsCounts(workspaceId: string, now: string): Promise<WorkspaceSettingsCounts | null>
  /** Resources' two tab pills. */
  resourceCounts(organizationId: string): Promise<ResourceCounts>
  /** A person's Inbox in an organization, newest first, with the pills' counts — one statement. */
  listNotifications(
    organizationId: string,
    userId: string,
    limit: number,
  ): Promise<NotificationList>
  /**
   * The rail's markers in one statement: the person's unread count, and
   * whether they have not seen one of `noteIds`. Null when they are not in
   * the organization.
   */
  getRailMarkers(
    userId: string,
    org: { id: string } | { slug: string },
    noteIds: string[],
  ): Promise<RailMarkersRow | null>
  /** False when the row isn't the person's in this organization. */
  markNotificationRead(
    organizationId: string,
    userId: string,
    id: string,
    now: string,
  ): Promise<boolean>
  markAllNotificationsRead(organizationId: string, userId: string, now: string): Promise<number>
  /** Deletes rows last touched before `before`; how many went. */
  purgeNotifications(before: string): Promise<number>
  /** Where the organization's alerts go besides the Inbox. */
  readonly notificationChannels: NotificationChannelStore
  /** Those alerts on their way. */
  readonly alerts: AlertStore
  /** Which model each organization's Assistant uses. */
  readonly assistantSettings: AssistantSettingsStore
  /** The conversations with it, and what it may put back or carry out. */
  readonly assistantChats: AssistantChatStore
  readonly assistantActions: AssistantActionStore
  readonly assistantUndo: AssistantUndoStore
  readonly assistantProposals: AssistantProposalStore
  readonly assistantMentions: AssistantMentionStore
  /** What it used, by day. */
  readonly assistantUsage: AssistantUsageStore
  /** Deletes the sign-in links and other one-time proofs that ran out before `before` (ISO); how many went. */
  purgeExpiredVerifications(before: string): Promise<number>
  /** Agent apps' tokens that ran out or were revoked before `before`, and used client assertions; how many went. */
  purgeExpiredOAuthTokens(before: string): Promise<number>
  /** Agent apps registered before `before` that no one approved; returns how many. */
  purgeUnusedOAuthClients(before: string): Promise<number>
  getReleaseVisit(userId: string): Promise<ReleaseVisitRow | null>
  setReleaseVisit(userId: string, at: string, seenIds: string[]): Promise<ReleaseVisitRow>

  // Workflow Versions
  createVersion(data: CreateVersionData): Promise<WorkflowVersion>
  /** The workflow's version; another workflow's is not found, by the read itself. */
  getWorkflowVersion(workflowId: string, id: string): Promise<WorkflowVersion | null>
  /** The version with the highest number — the one a save builds on — or null before the first save. */
  getLatestVersion(workflowId: string): Promise<WorkflowVersion | null>
  /** The newest version's id, number and graph; null before the first save. */
  getLatestGraph(workflowId: string): Promise<LatestGraph | null>
  /** A version to revert to, with the node count of the workflow's latest version. */
  getVersionForRevert(workflowId: string, id: string): Promise<VersionForRevert | null>
  /**
   * Stores one save of a workflow's version with everything that follows it
   * — the current-version pointer, the project files it seeds, swaps or
   * replaces, and the library usage rows — as one unit: all of it, or none.
   * A draft is saved over only while it still holds the text the caller
   * read, is still the newest version and has never gone out on any account;
   * what follows is written only while the version is still the one the save
   * means. A `new` write at a number that is taken surfaces as
   * `isUniqueViolation`.
   */
  saveVersion(save: VersionSave): Promise<VersionSaveOutcome>
  listVersionsByWorkflow(
    workflowId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<WorkflowVersionListItem>>
  /**
   * Locks or unlocks the workflow's version in one statement and answers it
   * as written, without its IR; null when it isn't that workflow's version.
   */
  setVersionLocked(
    versionId: string,
    workflowId: string,
    locked: boolean,
  ): Promise<VersionLockRecord | null>
  /** The latest version and whether it ever went out on any account, in one statement. */
  getLatestVersionForSave(workflowId: string): Promise<LatestVersionForSave | null>
  /** What the offer to switch names in code reads, in one statement; null with no version. */
  getNameSwitchRead(workflowId: string): Promise<NameSwitchRead | null>
  /** Records that a workflow keeps its older names in code, so the offer is not made again. */
  keepOlderNames(workflowId: string): Promise<void>
  /** Why a version may not be deleted, in one statement; null when it isn't the workflow's. */
  getVersionDeleteCheck(versionId: string, workflowId: string): Promise<VersionDeleteCheck | null>
  /**
   * Deletes the workflow's version in one statement that carries the rules:
   * unlocked, not current, not live on any account, with at least `keep`
   * newer versions. Its number, or null when nothing was deleted.
   */
  deleteVersionIfAllowed(
    versionId: string,
    workflowId: string,
    keep: number,
  ): Promise<number | null>

  // Connections
  /**
   * Writes and answers the row as the list shows it. Null when a project id
   * isn't the organization's: then nothing is written.
   */
  createConnection(
    data: ConnectionWrite & { id: string; createdBy: string },
  ): Promise<ConnectionListRow | null>
  /** The row as stored: credentials decrypted, never refreshed. Routes pass the organization. */
  getProviderConnectionById(id: string, organizationId?: string): Promise<Connection | null>
  /** Where the organization's connection sits (provider, name, owning project), credentials unread. */
  getConnectionPlace(id: string, organizationId: string): Promise<ConnectionPlace | null>
  /**
   * What a deploy of the workflow reads about the organization's account, in
   * one statement: its credentials, whether it serves the project, whether
   * the version live on it is locked, and the settings saved for it.
   */
  getConnectionForDeploy(
    id: string,
    organizationId: string,
    projectId: string,
    workflowId: string,
  ): Promise<DeployConnection | null>
  /** Deploy's settings for one account: provider, project coverage and the workflow's stored config, in one read. */
  getDeployConfigFor(
    id: string,
    organizationId: string,
    projectId: string,
    workflowId: string,
  ): Promise<DeployConfigLookup | null>
  /**
   * Where the workflow is live on that account (provider, URL), without its credentials; null if
   * not live there. A null `id` means the account of its newest successful deploy on one its project
   * still uses; a named one the project no longer uses is answered `dropped`.
   */
  getLiveService(
    id: string | null,
    organizationId: string,
    workflowId: string,
  ): Promise<LiveService | null>
  /**
   * The org's connection, only if the workflow has a successful deployment made with it, with the
   * version live there and its lock. A null `id` is not accepted: a take down names its account.
   * Answered also for an account the project no longer uses, so what is live there can be taken down.
   */
  getTakedownTarget(
    connectionId: string,
    organizationId: string,
    workflowId: string,
  ): Promise<TakedownTarget | null>
  /**
   * The org's connection, only if the workflow has a successful deployment made with it. A null
   * `id` means the account of its newest successful deploy on one its project still uses; a named one
   * the project no longer uses is answered `dropped`, without credentials.
   */
  getConnectionDeployedWith(
    id: string | null,
    organizationId: string,
    workflowId: string,
  ): Promise<DeployedConnection | null>
  /**
   * Which account the workflow can be run on, by the same rule: its id and
   * provider only, null for one its project no longer uses. No credential is read.
   */
  getLiveAccount(
    id: string | null,
    organizationId: string,
    workflowId: string,
  ): Promise<{ id: string; provider: string } | null>
  /** The dashboard's list: who added each, the projects it serves, its deployments. */
  listConnections(
    organizationId: string,
    options?: ConnectionListOptions,
  ): Promise<PaginatedResult<ConnectionListRow>>
  /**
   * The organization's own accounts (no project's), as the list orders them:
   * id, name, decrypted credentials and token status — one statement.
   * `excludeProviders` leaves those providers' connections out.
   */
  listConnectionAccounts(
    organizationId: string,
    pagination?: PaginationParams,
    options?: { excludeProviders?: readonly string[] },
  ): Promise<PaginatedResult<ConnectionAccountRow>>
  /**
   * Answers the row as the list shows it; null when nothing was written —
   * the row isn't the organization's, or a project id isn't.
   */
  updateConnection(id: string, data: ConnectionUpdate): Promise<ConnectionListRow | null>
  /** Connections whose token was never checked or last checked before `before`, oldest first. */
  connectionsDueForTokenCheck(
    provider: string,
    before: string,
    limit: number,
  ): Promise<Connection[]>
  /**
   * Connections stored before their facts were kept beside the credentials
   * (credentials decrypted), at most `limit` in id order, after `afterId`;
   * none once every row is derived.
   */
  connectionsMissingFacts(
    limit: number,
    afterId?: string,
  ): Promise<Pick<Connection, 'id' | 'provider' | 'credentials'>[]>
  /** Stores facts derived from those rows, skipping any written since; answers how many took theirs. */
  storeConnectionFacts(rows: { id: string; facts: ConnectionFacts }[]): Promise<number>
  /** Stores a check unless the row was re-checked since it was read; null when skipped. */
  recordConnectionTokenCheck(
    id: string,
    readCheckedAt: string | null,
    check: ConnectionTokenCheck,
  ): Promise<CheckedConnectionPlace | null>
  /** Warns creators and org owners/admins of tokens about to expire; rows written. */
  notifyExpiringConnections(check: ExpiringConnectionsCheck): Promise<number>
  /**
   * Deletes one of the organization's own connections unless a workflow is
   * still deployed with it (checked in the statement), and hands back what it
   * held (credentials decrypted, to withdraw its grant). Refused: how many
   * workflows and the first few names; `missing` when no such row was there.
   * `clearNotices` are group-key prefixes of its notifications, deleted in the
   * same unit once the row is gone. `leaveRunning`: its live deploys are
   * recorded as taken down in the same unit first (never while one is on its
   * way), and `left` names the Workers left on the account.
   */
  deleteConnection(
    id: string,
    organizationId: string,
    options?: { clearNotices?: string[]; leaveRunning?: { takenDownBy: string | null } },
  ): Promise<ConnectionDeleteOutcome>
  /**
   * How many workflows are still deployed with the account; null when it is gone. For saying why a write
   * that checks this in its own statement (`deleteConnection`, `updateConnection` with `unlessDeployed`)
   * was refused, never for deciding one.
   */
  countStillDeployedOnConnection(id: string): Promise<number | null>
  /**
   * The credentials (decrypted) of each connection the workflow may be running with: live there, or a
   * deploy on its way. Which provider account each names is the provider's to read.
   */
  listCredentialsWhereDeployed(workflowId: string): Promise<string[]>
  /** The project's own account (never a shared one). */
  getProjectOwnedConnection(id: string, projectId: string): Promise<Connection | null>

  // A project's accounts (23a–23c)
  /** Its accounts and workspace rows; `viewer` sees the workspaces they can open. Null: not the org's. */
  listProjectConnections(
    projectId: string,
    organizationId: string,
    viewer?: string,
  ): Promise<ProjectConnectionsRows | null>
  /**
   * The project's default and, with `workspaceId`, where that workspace deploys
   * (null when `viewer` can't open it). Null: not the org's project.
   */
  getProjectConnectionSummary(
    projectId: string,
    organizationId: string,
    workspaceId: string | null,
    viewer?: string,
  ): Promise<ProjectConnectionSummaryRow | null>
  /** The organization's accounts as the project's Add connection lists them. */
  listAvailableProjectConnections(
    projectId: string,
    organizationId: string,
    viewer?: string,
  ): Promise<AvailableConnectionRow[]>
  /** Adds organization accounts that serve the project; the first becomes its default. */
  addProjectConnections(input: {
    projectId: string
    organizationId: string
    connectionIds: string[]
    createdBy: string
  }): Promise<{
    added: { id: string; name: string }[]
    alreadyAdded: string[]
    defaultId: string | null
  }>
  /**
   * Connects a new account from the project, and with `forWorkspace` points
   * that workspace at it in the same unit (`workspaceName` then). Null when
   * the project isn't the org's or the workspace isn't the project's:
   * nothing is written.
   */
  createProjectConnection(
    input: ProjectConnectionCreate,
  ): Promise<{ id: string; name: string; isDefault: boolean; workspaceName?: string } | null>
  /** Makes one of the project's accounts its default; its name, or null when it isn't one. */
  setProjectDefaultConnection(projectId: string, connectionId: string): Promise<string | null>
  /** Points a workspace at one of the project's accounts, or back to the default. */
  setWorkspaceConnection(input: {
    projectId: string
    workspaceId: string
    connectionId: string | null
    setBy: string
  }): Promise<WorkspaceConnectionChange>
  /**
   * Takes an account off the project (an owned one is deleted); null when it
   * wasn't one. One of a provider in `fixedProviders` is left as it is and
   * answered with `fixed`.
   */
  removeProjectConnection(
    projectId: string,
    connectionId: string,
    options?: { fixedProviders?: readonly string[]; clearNotices?: NoticesToClear },
  ): Promise<ProjectConnectionRemoval | null>
  /**
   * What is live on each account a workflow has a successful deployment with (that
   * account's newest), latest first: what a trigger may name.
   */
  listLiveDeployments(workflowId: string): Promise<LiveDeploymentRow[]>
  /** The accounts Deploy offers a workflow, the chosen one flagged. */
  listDeployTargets(projectId: string, workspaceId: string | null): Promise<DeployTargetRow[]>
  /** The provider of the account Deploy picks first there (chosen, else first listed); no credentials read. */
  getChosenDeployProvider(projectId: string, workspaceId: string | null): Promise<string | null>

  // Workflow Runs
  createRun(data: CreateRunData): Promise<WorkflowRun>
  /** The run, or null when that workflow already has one on that instance and account (nothing written). */
  createRunForInstance(data: CreateRunData): Promise<WorkflowRun | null>
  /**
   * Takes what a run's own tracker delivered: the run and the steps that changed, each kept only where it is
   * newer than what is stored. Nothing is written unless the delivery's key is the workflow's own on that
   * account and both are still the organization's.
   */
  recordRunDelivery(delivery: RunDeliveryRecord): Promise<RunDeliveryOutcome>
  /**
   * Takes a function's report of one of its own calls: recorded as a run unless one is there under that
   * instance id, which is left as it is. Nothing is written unless the report's key is the function's own
   * on that account and both are still the organization's.
   */
  recordCallReport(report: CallReportRecord): Promise<CallReportOutcome>
  /**
   * Marks as lost the open runs nothing is heard of: those whose trackers last delivered before `before`
   * (milliseconds), and those of workflows that no tracker has delivered and that were recorded before
   * `neverBefore` (ISO). How many.
   */
  markRunsNotHeardFrom(before: number, neverBefore: string, at: string): Promise<number>
  /**
   * Deletes up to `limit` runs that were over or lost before `before` (ISO: started and last written
   * before it), oldest first, with their steps, passing over the `skip` oldest. How many: fewer than
   * `limit` when none is left.
   */
  purgeRuns(before: string, limit: number, skip?: number): Promise<number>
  /**
   * The config snapshot a version went out with on that account, whose step manifest names each step's
   * node; null when no deploy of it there went out.
   */
  getDeployedSnapshot(of: {
    workflowId: string
    connectionId: string
    versionId: string
    versionNumber: number
  }): Promise<string | null>
  /**
   * A failed run's workflow and place, and the step it stopped at; null when the workflow is not that
   * organization's.
   */
  getRunFailure(
    runId: string,
    workflowId: string,
    organizationId: string,
  ): Promise<RunFailure | null>
  /**
   * How each recorded run came out, with its workflow's kind, name and place, for all of them in one read.
   * In the order asked; null where the run isn't that workflow's or the workflow isn't that organization's.
   */
  getRunOutcomes(
    refs: readonly { runId: string; workflowId: string; organizationId: string }[],
  ): Promise<Array<RunOutcome | null>>
  /** `getWorkflowFailurePlace` for several workflows in one read, in the order asked. */
  getWorkflowFailurePlaces(
    refs: readonly { workflowId: string; organizationId: string }[],
  ): Promise<Array<FailurePlace | null>>
  /** A workflow's name and place, for a failure notice with no run behind it; null when it isn't that organization's. */
  getWorkflowFailurePlace(workflowId: string, organizationId: string): Promise<FailurePlace | null>
  /** One run of that workflow in the columns its page shows; null when it isn't that workflow's. */
  getRunDetail(runId: string, workflowId: string): Promise<RunDetail | null>
  /**
   * What moves on that workflow's run's page, its stored steps with it; one read. With `seen` (as an
   * earlier read answered `stepsAt`) the steps are null while nothing has been delivered since.
   */
  getRunStateWithSteps(
    runId: string,
    workflowId: string,
    seen?: RunStepsMark,
  ): Promise<RunStateWithSteps | null>
  /**
   * A run as its page opens on it, with its account when that is the
   * organization's and whether it is still one of `projectId`'s; one read.
   * `httpOff` is read only when asked for, and is false otherwise.
   */
  getRunPage(
    runId: string,
    workflowId: string,
    organizationId: string,
    projectId: string,
    options?: { httpOff?: boolean },
  ): Promise<RunPageRow | null>
  /**
   * The payload a run was started with, and a call's body type; with an account, only a run
   * started on it.
   */
  getRunParams(
    runId: string,
    workflowId: string,
    connectionId?: string,
  ): Promise<{ params: string | null; contentType: string | null } | null>
  /**
   * Where a run's tracker is asked to deliver, and the key that call is signed with, only through the
   * organization's own account; one read, no credentials. Null when the run isn't that workflow's.
   */
  getRunTracker(
    runId: string,
    workflowId: string,
    organizationId: string,
  ): Promise<RunTrackerTarget | null>
  /** A run with its control name and, only when it is the organization's and its project still uses it, its account; one read. */
  getRunControl(
    runId: string,
    workflowId: string,
    organizationId: string,
  ): Promise<RunControlTarget | null>
  /** Newest first; with `filter.failed`, only the runs that failed. */
  listRunsByWorkflow(
    workflowId: string,
    pagination?: PaginationParams,
    filter?: RunsByWorkflowFilter,
  ): Promise<PaginatedResult<RunListRow>>
  /**
   * Records what a control button did to a run: its status, and when it was pressed (milliseconds). False
   * when the run has already ended, or is not there, and nothing is written.
   */
  recordRunControl(id: string, status: string, at: number): Promise<boolean>
  /** With `visibleTo`, only runs of workflows in workspaces that person can open. */
  listRecentRunsByProject(
    projectId: string,
    pagination?: PaginationParams,
    visibleTo?: string,
  ): Promise<PaginatedResult<RunListRow>>

  // Run steps (per-step telemetry)
  /** One step's output and tries, only for that run of that workflow. */
  getRunStepExtras(stepId: string, runId: string, workflowId: string): Promise<RunStepExtras | null>
  /** That run's steps as its list shows them; none when the run isn't that workflow's. */
  listRunSteps(runId: string, workflowId: string): Promise<RunStepListRow[]>

  // Project files (user-authored modules/assets/config, folded into the IR at prepare)
  listWorkflowFiles(workflowId: string): Promise<WorkflowFile[]>
  /** Paths, hashes and sizes only — for listings and ownership checks. */
  listWorkflowFileSummaries(workflowId: string): Promise<WorkflowFileSummary[]>
  /** The paths of the workflow's files inside one folder, by path: for a reader that needs the file names alone. */
  listWorkflowFilePathsUnder(workflowId: string, folder: string): Promise<{ path: string }[]>
  getWorkflowFile(workflowId: string, path: string): Promise<WorkflowFile | null>
  /** The text of those of `paths` the workflow has: one statement, path and text only. */
  listWorkflowFileSources(
    workflowId: string,
    paths: readonly string[],
  ): Promise<{ path: string; source: string }[]>
  /** The stored file's content hash, without its text; null when there is no such file. */
  getWorkflowFileHash(workflowId: string, path: string): Promise<string | null>
  /** Seeds files with no cap or precondition: a request writes through `writeWorkflowFile`. */
  upsertWorkflowFile(data: UpsertWorkflowFileData): Promise<WorkflowFile>
  upsertWorkflowFiles(rows: UpsertWorkflowFileData[]): Promise<WorkflowFile[]>
  /**
   * Writes one project file with its precondition and the project's caps in
   * the statement itself. Null when it was refused: the path was taken
   * (`create`), the stored file was missing or changed (`replace`), or the
   * project would pass a cap.
   */
  writeWorkflowFile(write: WorkflowFileWrite): Promise<WorkflowFileSummary | null>
  /**
   * True when a row was removed; with `expectedHash` only while it matches.
   * `retire` clears those workflow settings in the same unit, and only when
   * the file goes.
   */
  deleteWorkflowFile(removal: WorkflowFileRemoval): Promise<boolean>
  /**
   * A handler conversion as one unit: its modules, the deploy settings it
   * folded, and the removal of the file it replaces. Null when that file
   * changed since it was read: nothing was written.
   */
  convertWorkflowHandlers(data: HandlerConversionWrite): Promise<WorkflowFileSummary[] | null>

  // Test sessions (disposable workers running a workflow before deploy)
  /**
   * A hex digest of `input`, keyed with the server's encryption key when one
   * is configured, for a stored fingerprint whose input holds secret values
   * (a test session's source). Without a key the values are stored in the
   * clear anyway, and it is a plain SHA-256.
   */
  fingerprint(input: string): Promise<string>
  /** The bindings of the workflow that have a test database; never the connection strings. */
  listTestDatabaseNames(workflowId: string): Promise<string[]>
  /**
   * The connection string of each binding's test database, decrypted. They
   * hold passwords: only the start of a test session reads them.
   */
  getTestDatabases(workflowId: string): Promise<Record<string, string>>
  /** Sets a binding's test database, over the one it had. */
  setTestDatabase(data: TestDatabaseWrite): Promise<void>
  /** False when the binding had none. */
  removeTestDatabase(workflowId: string, binding: string): Promise<boolean>
  /**
   * Records a session as `starting` if both caps have room — the counts are
   * subqueries of the INSERT. Null when a cap was full.
   */
  reserveTestSession(
    data: ReserveTestSessionData,
    limits: ReserveTestSessionLimits,
  ): Promise<TestSession | null>
  /**
   * Publishes the session as running, with the worker's process and port when
   * its runner has them; null unless still `starting` and in time.
   */
  activateTestSession(
    id: string,
    userId: string,
    processId: string | null,
    port: number | null,
    cutoffs: TestSessionCutoffs,
  ): Promise<TestSession | null>
  /**
   * Session + workflow + expiry, scoped to its owner, project and (when given)
   * workspace in one statement. The owner must still be an Editor or Admin
   * where the workflow sits, as starting it took; `toStop` drops that, since
   * their own session is always theirs to stop.
   */
  getOwnedTestSession(
    id: string,
    userId: string,
    projectId: string,
    cutoffs: TestSessionCutoffs,
    workspaceId?: string,
    options?: { toStop?: boolean },
  ): Promise<OwnedTestSession | null>
  /** The user's newest live session for a workflow — never an expired one. */
  getLiveTestSessionForWorkflow(
    workflowId: string,
    userId: string,
    cutoffs: TestSessionCutoffs,
  ): Promise<TestSession | null>
  /** Concurrency (per user, all projects) and quota (per project), for refusal messages. */
  getTestSessionUsage(
    projectId: string,
    userId: string,
    quotaWindowStart: string,
  ): Promise<TestSessionUsage>
  /**
   * A use of a live session: bumps its idle clock and answers it, held to its
   * owner, the project (and workspace, when given) and their right to edit
   * there, in one statement. Null when it is not theirs here, not running, or
   * expired; `getOwnedTestSession` then says which.
   */
  useTestSession(
    id: string,
    userId: string,
    projectId: string,
    cutoffs: TestSessionCutoffs,
    workspaceId?: string,
  ): Promise<TestSession | null>
  /** Bumps the idle clock; false once the session is expired, finished, not theirs, or they can no longer edit there. */
  touchTestSession(id: string, userId: string, cutoffs: TestSessionCutoffs): Promise<boolean>
  /**
   * Starts (`until`, the last fire in epoch ms) or stops (`null`) a live session's
   * schedules, as a use of it; null once it is expired, finished, not theirs,
   * or they can no longer edit there.
   */
  setTestSessionSchedules(
    id: string,
    userId: string,
    until: number | null,
    cutoffs: TestSessionCutoffs,
  ): Promise<TestSession | null>
  /** False when another writer already finished it (the transition is in the statement). */
  markTestSessionStopped(
    id: string,
    status: Extract<TestSessionStatus, 'stopped' | 'failed'>,
    options?: { userId?: string; error?: string },
  ): Promise<boolean>
  /**
   * Removes a reservation whose start never happened, so it counts toward no
   * cap or quota. False when it is no longer starting (it ran, or was ended).
   */
  releaseTestSession(id: string): Promise<boolean>
  /** Sessions past a cut-off, oldest first, with reasons; one user's when given. */
  listExpiredTestSessions(
    cutoffs: TestSessionCutoffs,
    limit: number,
    userId?: string,
  ): Promise<ExpiringTestSession[]>
  /** Every unfinished session for a workflow, whoever started it. */
  listUnfinishedTestSessionsForWorkflow(workflowId: string): Promise<TestSession[]>
  /**
   * A user's unfinished sessions, anywhere, past the `keep` they used last:
   * the ones in the way of a new start under a per-user cap of `keep + 1`.
   */
  listTestSessionsInTheWay(userId: string, keep: number): Promise<TestSession[]>
  /**
   * Writes off a runtime's sessions without touching their workers (boot
   * cleanup); with `reservedBefore`, only those reserved before then.
   */
  markTestSessionRuntimeAbandoned(
    runtime: TestSession['runtime'],
    error: string,
    reservedBefore?: string,
  ): Promise<TestSession[]>

  // Deployments
  createDeployment(data: {
    id: string
    workflowId: string
    versionId: string
    versionNumber: number
    connectionId: string
    serviceName: string
    serviceUrl?: string
    /** The provider's name for what was deployed, which its runs are found under. */
    deployedName?: string
    status: string
    error?: string
    configSnapshot?: string
    createdBy?: string
    /** The library versions it bundled, written in the same unit. */
    libraryVersions?: DeploymentLibraryVersion[]
  }): Promise<Deployment>
  /**
   * Records a deploy as it starts (`deploying`); settles this workflow's
   * running rows started before `staleBefore` as interrupted. `busy` names the
   * running deploy when one already holds the workflow.
   */
  startDeployment(data: StartDeploymentData, staleBefore: string): Promise<StartDeploymentResult>
  /** `deploying` → `uploading`; false when a cancel was asked for first. */
  markDeploymentUploading(id: string): Promise<boolean>
  /** Settles a deploy as `success`, `failed` or `cancelled`. */
  settleDeployment(id: string, outcome: SettleDeploymentData): Promise<void>
  /** Asks a running deploy of this workflow to stop; says what it found. */
  requestDeploymentCancel(
    workflowId: string,
    id: string,
    userId: string | null,
  ): Promise<CancelDeploymentAnswer>
  /** A deployment's status, or null when the row is gone. */
  readDeploymentStatus(id: string): Promise<string | null>
  /** The workflow's running deploy (version, account, who, when); null with none in flight. */
  readDeploymentInFlight(workflowId: string): Promise<DeploymentInFlightRow | null>
  /** A locked version is live on any of its accounts. */
  hasLockedLiveVersion(workflowId: string): Promise<boolean>
  listDeploymentsByWorkflow(
    workflowId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<DeploymentListItem>>
  /** Across the project's workflows `visibleTo` can open, or one workspace's with `workspaceId`. */
  listRecentDeploymentsByProject(
    projectId: string,
    pagination?: PaginationParams,
    visibleTo?: string,
    workspaceId?: string,
  ): Promise<PaginatedResult<DeploymentListItem>>
  /**
   * A takedown on one account: its successful rows made up to `before`, through any
   * connection to it, read `taken_down` (a deploy finishing during the takedown stays live); the rows
   * stay as history, and the other accounts' are untouched. With no deploy left there, its
   * report key goes too; its active runs there become due. It records a worker already
   * destroyed, so it never refuses: the lock is checked before the destroy
   * (`getTakedownTarget`). `left`: the worker was left running, so only the deploys through this
   * connection are recorded: another one to the account may still take it down. Answers whether
   * anything was taken down.
   */
  takeDownDeploymentsOnConnection(
    workflowId: string,
    connectionId: string,
    before: string,
    takenDownBy: string | null,
    options?: { left?: boolean },
  ): Promise<boolean>

  // Deployment Configs
  getDeploymentConfig(workflowId: string, connectionId: string): Promise<DeploymentConfig | null>
  /**
   * Stores the workflow's settings for that account. With `replaces` (the stored settings the
   * caller merged over, null for none) it writes only while those are still what is stored, and
   * answers false when another save got in between. A successful deploy stores the settings it
   * went out with through its own statement, whatever is stored.
   */
  upsertDeploymentConfig(data: {
    id: string
    workflowId: string
    connectionId: string
    provider: string
    config: string
    updatedBy?: string
    replaces?: string | null
  }): Promise<boolean>
  listDeploymentConfigsByWorkflow(workflowId: string): Promise<DeploymentConfig[]>
  /** Whether any of the workflow's stored deploy settings holds a non-empty list under one of `keys` (old schedules). */
  hasDeploySettingList(workflowId: string, keys: readonly string[]): Promise<boolean>

  // Access keys (B3): one level each — organization, project or workspace — with
  // a grid of permissions; every list is one statement at its level.
  /** Null when the creator cannot open every scope in the set (all-or-nothing). */
  createApiKey(data: CreateApiKeyData): Promise<ApiKey | null>
  /**
   * The key, whether its creator is still a member of its organization,
   * whether the key that minted it is live, and the key's live scope set —
   * one read. The addressed place is matched against the set at request time.
   */
  getApiKeyAuthByHash(keyHash: string): Promise<ApiKeyAuth | null>
  /** An OAuth grant (an `oauth` key row) for the client its token was issued to. */
  getApiKeyAuthByOAuthGrant(id: string, clientId: string): Promise<ApiKeyAuth | null>
  /** The newest live grant this session approved within `withinMs`, or null. */
  findPendingOAuthGrant(sessionId: string, withinMs: number): Promise<PendingOAuthGrant | null>
  /** A token was issued for the grant: it no longer waits on its session. */
  claimLiveOAuthGrant(id: string, userId: string): Promise<boolean>
  /** The projects and workspaces among a key's scope ids that belong to its organization, by name. */
  keyPlaces(
    organizationId: string,
    projectIds: string[],
    workspaceIds: string[],
  ): Promise<KeyPlace[]>
  /** A key's organization and the places among its scope ids that belong to it, with their slugs. */
  keyReach(
    organizationId: string,
    projectIds: string[],
    workspaceIds: string[],
  ): Promise<KeyReachRow[]>
  /** The newest live grant this person gave the client in the organization, or null. */
  getLiveOAuthGrant(
    userId: string,
    clientId: string,
    organizationId: string,
  ): Promise<LiveOAuthGrant | null>
  /** Revokes this person's other live grants to the client: a new approval replaces them. */
  revokeOtherOAuthGrants(
    userId: string,
    clientId: string,
    keepId: string,
  ): Promise<(RevokedApiKey & { organizationId: string })[]>
  /**
   * A project's keys page: its own single-project keys and the keys reaching it
   * from elsewhere (expired bundles excluded). `fullReach` (an organization
   * admin) discloses a reaching bundle's whole scope set; otherwise it shows
   * only its slice here.
   */
  listApiKeysByProject(
    organizationId: string,
    projectId: string,
    visibleTo?: string,
    fullReach?: boolean,
    now?: string,
  ): Promise<ApiKeyScopedRows>
  /** The keys that live at the organization: its organization-level keys and its multi-project keys. */
  listApiKeysByOrganization(
    organizationId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<ApiKeyListItem>>
  /** Live keys reaching each workspace of the project, for the workspaces the viewer can open. */
  countApiKeysByWorkspace(projectId: string, viewerId: string): Promise<WorkspaceKeyCount[]>
  /**
   * A workspace's keys page: its own single-workspace keys and the keys reaching
   * it from elsewhere. `fullReach` (an organization admin) discloses a reaching
   * bundle's whole scope set; otherwise it shows only its slice here.
   */
  listApiKeysByWorkspace(
    workspaceId: string,
    now: string,
    fullReach?: boolean,
  ): Promise<ApiKeyScopedRows>
  /**
   * Notes a use of the key, unless one is already noted at or after
   * `unlessSince`: a key in steady use is written once a window, not once a request.
   */
  updateApiKeyLastUsed(id: string, lastUsedAt: string, unlessSince: string): Promise<void>
  /** The whole-key kill-switch, from the key's home; null when no such live key there. */
  revokeApiKey(id: string, target: ApiKeyTarget): Promise<RevokedApiKey | null>
  /**
   * A live key of its own secret, read at its home before it is changed; null
   * when none lives there. `opens` is about `actsFor`, or its creator.
   */
  getHeldApiKey(id: string, target: ApiKeyTarget, actsFor?: string): Promise<HeldApiKey | null>
  /** Changes a key's grid and expiry; false when it changed since `held` was read. */
  editApiKey(held: HeldApiKey, target: ApiKeyTarget, edit: KeyEdit): Promise<boolean>
  /** Gives a key a new secret and holder, ending the old one; false when it changed since `held` was read. */
  replaceApiKeySecret(
    held: HeldApiKey,
    target: ApiKeyTarget,
    next: KeyReplacement,
  ): Promise<boolean>
  /** Per-consumer revoke: one place drops its own slice; the last to go stamps the key dead. Null when no live slice. */
  revokeApiKeyScope(target: ApiKeyScopeTarget): Promise<RevokedApiKey | null>

  // Environment Variables (B4): one row per level, pinned to its place
  /**
   * Writes a variable at `place`: org-wide as is; a project's or a
   * workspace's only when the place is the organization's and the author can
   * open it (checked by the insert). Null when that check failed; a name
   * already set at the place surfaces as `isUniqueViolation`.
   */
  createEnvVar(data: {
    id: string
    place: VariablePlace
    createdBy: string
    name: string
    value: string
    isSecret: boolean
    /** False when the caller lists the places next (`addEnvVarReach`); default true. */
    allPlaces?: boolean
  }): Promise<ShownEnvVar | null>
  /** The organization's own rows, each with how many projects `visibleTo` can open set the name themselves. */
  listEnvVarsByOrganization(
    organizationId: string,
    pagination?: PaginationParams,
    visibleTo?: string,
    options?: { seeAll?: boolean },
  ): Promise<PaginatedResult<OrgEnvVar>>
  /** The project's own rows, not its workspaces'. */
  listEnvVarsByProject(
    organizationId: string,
    projectId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<ShownEnvVar>>
  listEnvVarsByWorkspace(
    organizationId: string,
    projectId: string,
    workspaceId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<ShownEnvVar>>
  /** Each name once as the project resolves it (project over org), with where it is set and the viewer's workspaces that override it. */
  listResolvedVariablesForProject(
    organizationId: string,
    projectId: string,
    visibleTo?: string,
  ): Promise<ResolvedProjectVariable[]>
  /** Each name once as the workspace resolves it (workspace › project › org), with its source and what it overrides. */
  listResolvedVariablesForWorkspace(
    organizationId: string,
    projectId: string,
    workspaceId: string,
  ): Promise<ResolvedWorkspaceVariable[]>
  /**
   * Updates the row only where it is addressed (`place`): a row of another
   * level answers like a missing one. Null when no row matches — or when the
   * update would make a stored secret readable (isSecret flipped false with
   * no replacement value).
   */
  updateEnvVar(
    id: string,
    place: VariablePlace,
    data: { name?: string; value?: string; isSecret?: boolean; allPlaces?: true },
  ): Promise<ShownEnvVar | null>
  /**
   * Writes a project's or organization's variable that applies only to the
   * listed workspaces / projects, with its list, in one atomic batch. Places
   * that set their own value of the name are left out; nothing is written when
   * an id is not one of the level's places (`unknown`), the place cannot be
   * written (`missing`) or every listed place sets its own value (`taken`).
   * `reached` are the ids the variable now applies to; the rest were skipped.
   */
  createEnvVarWithReach(
    data: {
      id: string
      place: VariablePlace
      createdBy: string
      name: string
      value: string
      isSecret: boolean
    },
    placeIds: string[],
  ): Promise<{ row: ShownEnvVar; reached: string[] } | { failure: 'missing' | 'unknown' | 'taken' }>
  /**
   * `updateEnvVar`, and the listed places added to the variable's list, in one
   * atomic batch. Never narrows: a variable that applies everywhere answers
   * `narrowing` and nothing is written; an id that is not one of its places
   * answers `unknown`; no such variable at `place` (or the secret refusal of
   * `updateEnvVar`) answers `missing`.
   */
  updateEnvVarWithReach(
    id: string,
    place: VariablePlace,
    data: { name?: string; value?: string; isSecret?: boolean },
    placeIds: string[],
  ): Promise<
    { row: ShownEnvVar; reached: string[] } | { failure: 'missing' | 'unknown' | 'narrowing' }
  >
  /** Deletes the row where it is addressed — false when no row matched there. */
  /** The deleted variable's name; null when none at that place. */
  deleteEnvVar(id: string, place: VariablePlace): Promise<string | null>
  /** Whether the row at the addressed place is a secret — the un-hide refusal's one check. */
  isSecretVariableAt(id: string, place: VariablePlace): Promise<boolean>
  /** A workflow row's own variables, decoded. */
  decodeWorkflowEnvVars(workflow: Workflow): Promise<WorkflowEnvVar[]>
  /**
   * One row per name — the closest level's (workspace › project › org),
   * chosen in the statement — for the names set at the workspace, its
   * project or the org. Without a workspace, project and org; without a
   * project, the org alone (a workspace without its project is ignored).
   * Resolving a `{{global.env.X}}` reference to a
   * value is the caller's job: the form of a reference is defined in
   * `@awaitstep/ir`, which this package is standalone from.
   */
  findEnvVarsByNames(
    organizationId: string,
    names: readonly string[],
    projectId?: string | null,
    workspaceId?: string | null,
  ): Promise<EnvVar[]>

  // Installed Nodes (Marketplace)
  installNode(data: {
    id: string
    organizationId: string
    nodeId: string
    version: string
    bundle: string
    installedBy: string
  }): Promise<InstalledNodeRow | null>
  /** Removes the install and answers what it was (its version, its own name); null when there was none. */
  uninstallNode(
    organizationId: string,
    nodeId: string,
  ): Promise<{ version: string; name: string | null } | null>
  /**
   * Each installed node, its version, and how many workflows use it in their
   * current version. With `counted` false nothing is counted and each usage is 0.
   */
  listNodeUsage(organizationId: string, counted?: boolean): Promise<NodeUsage[]>
  listInstalledNodes(
    organizationId: string,
    pagination?: PaginationParams,
  ): Promise<PaginatedResult<InstalledNodeRow>>
  /**
   * The bundles a node registry is built from, uncapped: all the
   * organization's installed nodes, or only those named in `nodeIds`.
   */
  listInstalledNodeBundles(
    organizationId: string,
    nodeIds?: readonly string[],
  ): Promise<InstalledNodeBundle[]>
  /** Which of the named nodes the organization has installed: ids only. */
  listInstalledNodeIds(organizationId: string, nodeIds: readonly string[]): Promise<string[]>
  /** The version the organization has installed, without its bundle; null when it has none. */
  getInstalledNodeVersion(organizationId: string, nodeId: string): Promise<string | null>
  /** Replaces the installed bundle and answers the row as written; null when the node is not installed. */
  updateInstalledNodeBundle(
    organizationId: string,
    nodeId: string,
    data: { version: string; bundle: string },
  ): Promise<InstalledNodeRow | null>

  // Uploaded images: photos and logos (the `image` table)
  insertImage(row: ImageInsert): Promise<void>
  /** Several rows as one unit. */
  insertImages(rows: ImageInsert[]): Promise<void>
  /** The database store's write and read of a row's bytes. */
  setImageData(id: string, data: Uint8Array): Promise<void>
  getImageData(id: string): Promise<Uint8Array | null>
  /** The image to serve, while its owner's column still names it; null otherwise. */
  getImage(id: string): Promise<ServableImage | null>
  /**
   * Points the owner's column at the image, as one unit with listing the
   * owner's other stored images (the caller deletes them). `set` is false
   * when the owner or the image row is gone, or the row was claimed.
   */
  setOwnerImage(owner: ImageOwner, imageId: string): Promise<{ set: boolean; others: string[] }>
  /** Clears the owner's column; every image the owner had stored, for the caller to delete. */
  clearOwnerImage(owner: ImageOwner): Promise<string[]>
  /** Claims every image the owner has stored and does not name, for deletion: the ids claimed. */
  claimOwnerImages(owner: ImageOwner, at: string): Promise<string[]>
  /** Rows written before `before` that no owner names, oldest first. */
  listUnreferencedImages(before: string, limit: number): Promise<string[]>
  /**
   * Claims rows no owner names for deletion: none can be pointed at after.
   * The ids claimed, whose bytes the caller deletes before `deleteImages`.
   */
  claimImages(ids: string[], at: string): Promise<string[]>
  /** Deletes claimed rows. */
  deleteImages(ids: string[]): Promise<void>
  /** Which of these ids still have a row. */
  existingImages(ids: string[]): Promise<string[]>
  /** Photos and logos still held inline as `data:` URLs. */
  listInlineImages(limit: number): Promise<InlineImageRow[]>
  /** Points moved owners at their new images and clears the rest, where they still hold `data:`. */
  replaceInlineImages(
    moved: { owner: ImageOwner; imageId: string }[],
    cleared: ImageOwner[],
  ): Promise<void>
  /** Clears photos and logos that are neither stored, inline, nor a provider avatar. */
  clearRemoteImages(): Promise<void>

  // Library: modules and custom nodes (working copy, versions, usages)
  /** The item if the caller may open it, with their rows at its owner: one statement. */
  getLibraryItemForUser(userId: string, itemId: string): Promise<LibraryItemAccess | null>
  /**
   * The item and its scaffold files as one unit, while its owner holds fewer
   * than `maxPerOwner` items; null when it is full. A taken slug throws a
   * unique violation.
   */
  createLibraryItem(data: CreateLibraryItemData, maxPerOwner: number): Promise<LibraryItem | null>
  /** One conditional update; the outcome says why it was refused. */
  updateLibraryItem(
    userId: string,
    itemId: string,
    changes: UpdateLibraryItemData,
  ): Promise<LibraryItemUpdateOutcome>
  /** False when something uses the item (the check is in the statement) or it is gone. */
  deleteLibraryItemIfUnused(itemId: string): Promise<boolean>
  /** Hands a workspace's item to its project, keeping its id and history (see `LibraryMoveOutcome`). */
  moveLibraryItemToProject(
    itemId: string,
    workspaceId: string,
    maxPerOwner: number,
  ): Promise<LibraryMoveOutcome>
  getLibrarySummary(scope: LibrarySummaryScope): Promise<LibrarySummary>
  listLibraryFiles(itemId: string): Promise<LibraryFile[]>
  listLibraryFileSummaries(itemId: string): Promise<LibraryFileSummary[]>
  getLibraryFile(itemId: string, path: string): Promise<LibraryFile | null>
  /**
   * Writes one file of the item's working copy as one unit with what follows
   * it. The mode's precondition, the item's file and size caps and the
   * read-only rule of a published version folder ride in the write itself;
   * the usage rows for what a code file imports are stored with it. Null
   * when the write was refused: nothing changed.
   */
  writeLibraryFile(write: LibraryFileWrite): Promise<LibraryFileSummary | null>
  /** Removes one file; with `imports`, the usage rows nothing imports any longer go with it. True when it was removed. */
  deleteLibraryFile(removal: LibraryFileRemoval): Promise<boolean>
  /**
   * The item's tree as its page lists it: the working copy, then (for a node) every published file
   * under its version's folder, read-only. One statement.
   */
  getLibraryTree(itemId: string, kind: LibraryKind): Promise<LibraryTreeFile[]>
  /** Every item one owner holds, each with its tree: one statement. */
  getLibraryOwnerTree(scope: LibraryOwnerScope): Promise<LibraryOwnerTree>
  /** The working copy with sources and the latest version's files: one statement. */
  getLibraryItemSources(itemId: string): Promise<LibraryItemSources>
  listLibraryVersions(itemId: string): Promise<LibraryVersionListItem[]>
  getLibraryVersion(itemId: string, version: string): Promise<LibraryVersionDetail | null>
  /** Whether the item has published this version. */
  libraryVersionExists(itemId: string, version: string): Promise<boolean>
  /** One published file, read out of its version in SQL. */
  getLibraryVersionFile(
    itemId: string,
    version: string,
    path: string,
  ): Promise<(LibraryVersionFile & { publishedAt: string }) | null>
  /** Each kept version's imports, newest first. */
  listLibraryVersionImports(itemId: string): Promise<LibraryVersionImports[]>
  /** What `#modules/<slug>` imports resolve to for a consumer, as a deploy resolves them. */
  resolveLibraryModules(
    place: { projectId: string; workspaceId: string | null; consumerItemId?: string },
    slugs: string[],
  ): Promise<LibraryResolvedModule[]>
  /** Version row, pruning to `keep`, working-copy changes and usage rows: one unit. */
  publishLibraryVersion(
    data: PublishLibraryVersionData,
    keep: number,
  ): Promise<PublishLibraryVersionOutcome>
  /** False when a publish moved the item's latest version first: nothing was restored. */
  restoreLibraryVersion(data: RestoreLibraryVersionData): Promise<boolean>
  /** Makes `slugs` the item's whole set of uses, resolved as a deploy resolves them. */
  rewriteLibraryUsages(place: LibraryConsumerPlace, slugs: string[]): Promise<void>
  /**
   * Every library item a workflow's bundle reaches from `roots`, each at its
   * latest published version, in one statement, within `limits`.
   */
  resolveLibraryBundle(
    roots: LibraryBundleRoots,
    limits: LibraryBundleLimits,
  ): Promise<LibraryBundle>
  /** The published custom nodes the workflow can place within `reach`, each at its latest version. */
  listWorkflowCustomNodes(
    workflowId: string,
    reach: WorkflowCustomNodeReach,
  ): Promise<WorkflowCustomNode[]>
  /** The templates of those nodes among `itemIds`, for the code preview. */
  listWorkflowCustomNodeTemplates(
    workflowId: string,
    itemIds: string[],
    reach: WorkflowCustomNodeReach,
  ): Promise<WorkflowCustomNodeTemplate[]>
  /** What the item uses and who uses it, as the caller may see them. */
  getLibraryUsages(userId: string, itemId: string): Promise<LibraryUsages>
  /** Who uses the item, as the caller may see them. */
  getLibraryConsumers(userId: string, itemId: string): Promise<LibraryConsumers>
}
