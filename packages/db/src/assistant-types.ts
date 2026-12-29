/** A provider someone connected, as a page may show it: its key is never part of it. */
export interface AssistantModelRow {
  provider: string
  /** The names it answers under, at least one; the first unless another is picked. */
  models: string[]
  /** Set for a provider without an address of its own. */
  address: string | null
  hasKey: boolean
  /** What an edit of it is guarded on. */
  revision: string
}

/** The same with its key, to send a request with. */
export interface AssistantModelSecrets {
  provider: string
  models: string[]
  address: string | null
  /** Null when it has none, or when it was saved under another encryption key. */
  key: string | null
  readable: boolean
  revision: string
}

export interface AssistantModelWrite {
  provider: string
  models: string[]
  address: string | null
  /** A new key, null for none; left out, the stored one stays. */
  key?: string | null
  setBy: string
  now: string
  /** The new revision. */
  revision: string
  /** The revision the edit started from; null when there was no model. */
  opened: string | null
}

/** One of an organization's own: it has a name, unique there whatever its case. */
export interface AssistantOwnModelWrite extends AssistantModelWrite {
  name: string
}

export interface AssistantOrgSettings {
  off: boolean
  /** The first connected first. */
  models: (AssistantModelRow & { id: string; name: string; off: boolean })[]
}

export interface AssistantInUse {
  off: boolean
  model: (AssistantModelSecrets & { id: string; name: string }) | null
  providersOff: boolean
}

/** The providers an organization's Assistant can use, with their models. */
export interface AssistantSettingsStore {
  get(organizationId: string): Promise<AssistantOrgSettings>
  /**
   * What answers a message: the switch, and of the providers that are on the
   * one with its key: `modelId`, else the first connected. `providersOff`:
   * there are some, and all of them are off.
   */
  forUse(organizationId: string, modelId?: string): Promise<AssistantInUse>
  /** One provider with its key, on or off, to test an edit of it with. */
  forEdit(organizationId: string, id: string): Promise<AssistantModelSecrets | null>
  /** False when another one has that name. */
  addModel(organizationId: string, id: string, write: AssistantOwnModelWrite): Promise<boolean>
  /** `changed` when it did since `opened`; `named` when another one has that name. */
  editModel(
    organizationId: string,
    id: string,
    write: AssistantOwnModelWrite,
  ): Promise<'saved' | 'changed' | 'named'>
  /** Its name; null when the model changed since `opened`. */
  removeModel(organizationId: string, id: string, opened: string): Promise<string | null>
  setOff(organizationId: string, off: boolean): Promise<void>
  /** Its name; null when it is not there. */
  setModelOff(organizationId: string, id: string, off: boolean): Promise<string | null>
  /** One owner's name, to say who can connect a model. */
  ownerName(organizationId: string): Promise<string | null>
}

/** Whose conversations: every read and write of one is held to both. */
export interface AssistantPerson {
  organizationId: string
  userId: string
}

export type AssistantTurnStatus = 'running' | 'done' | 'stopped' | 'failed'

export interface NewAssistantTurn {
  id: string
  chatId: string
  /** Makes the conversation with it, under this title; the one it `replaces` is deleted. */
  newChat?: { title: string; replaces?: string }
  text: string
  /** JSON. */
  place: string
  workflowId: string | null
  now: string
  /** A running turn last heard before this is dead, and ended as `closed`. */
  deadBefore: string
  /** The most messages of one person that may be answered at once, in all their chats. */
  atOnce: number
}

/** Tokens an answer took. */
export interface AssistantTokens {
  /** Cached tokens and cache writes included. */
  input: number
  /** Null when the provider doesn't say. */
  cached: number | null
  cacheWrites: number | null
  output: number
}

/** What one answer used, and of which connection. */
export interface AssistantUse {
  connection: {
    /** Null for the instance's model. */
    id: string | null
    name: string
    provider: string
  }
  model: string
  /** Null when the provider sent no counts. */
  tokens: AssistantTokens | null
}

/** Tokens added up; null where none of what was added had a count. */
export interface AssistantTokenTotals {
  input: number | null
  cached: number | null
  output: number | null
}

export interface AssistantModelUsage extends AssistantTokenTotals {
  /** Null for the instance's model. */
  connectionId: string | null
  name: string
  provider: string
  model: string
  /** The connection is gone. */
  removed: boolean
}

export interface AssistantWorkflowUsage extends AssistantTokenTotals {
  /** Null for chats about no workflow. */
  workflowId: string | null
  /** Null when there is none, or it is gone. */
  name: string | null
  project: string | null
}

/** What each organization's Assistant used, whoever's chats it was in. The most used first. */
export interface AssistantUsageStore {
  /** From `since` on, a day as `YYYY-MM-DD`. */
  byModel(organizationId: string, since: string, limit: number): Promise<AssistantModelUsage[]>
  byWorkflow(
    organizationId: string,
    since: string,
    limit: number,
  ): Promise<AssistantWorkflowUsage[]>
  /** Deletes the days before `before`; how many rows went. */
  purge(before: string): Promise<number>
}

export interface AssistantRound {
  /** JSON. */
  content: string
  nativeFor: string | null
  native: string | null
  /** What the page shows of it: JSON. */
  shown: string
  /** Added to the totals, also when the round itself is not kept. Left out when no whole answer came. */
  used?: AssistantUse
}

/** A stored round as the model is sent it again. */
export interface AssistantRoundRow {
  turnId: string
  seq: number
  /** JSON; null when it is left out to keep the conversation short, empty once it was let go. */
  content: string | null
  nativeFor: string | null
  native: string | null
}

/** Whether a turn's work may go on: it was stopped, the Assistant or its provider was switched off, its model changed, or its person left. */
export type AssistantTurnStanding =
  'running' | 'stopped' | 'off' | 'provider-off' | 'no-model' | 'closed'

export interface AssistantTurnRow {
  id: string
  text: string
  status: AssistantTurnStatus
  reason: string | null
  place: string
  heardAt: string
  createdAt: string
}

/** A workspace, as addresses name it. */
export interface AssistantSlugs {
  project: string
  workspace: string
}

export interface AssistantChatRow {
  id: string
  title: string
  workflowId: string | null
  /** Null when it is about none, or the workflow is gone. */
  workflowName: string | null
  updatedAt: string
  /** Where its workflow is. */
  projectSlug: string | null
  workspaceSlug: string | null
  tokens: AssistantTokenTotals
}

export type AssistantUndoState = 'kept' | 'undone' | 'mixed'

export interface AssistantChangeRow {
  id: string
  turnId: string
  workflowId: string
  workflowName: string
  state: AssistantUndoState
  /** The draft is still as this row left it, and has not been deployed since. */
  current: boolean
}

/** `variables` hands shared variables to a workflow; `publish` is of a Library item; `install` is of nodes, for the organization. */
export type AssistantActionKind =
  'deploy' | 'run' | 'test' | 'take-down' | 'delete' | 'variables' | 'publish' | 'install'
export type AssistantActionStatus = 'waiting' | 'working' | 'done' | 'failed' | 'cancelled'

export interface AssistantActionRow {
  id: string
  turnId: string
  kind: AssistantActionKind
  /** The workflow, the Library item a `publish` is of, or the project an `install` was asked in. */
  targetId: string
  /** JSON. */
  facts: string
  status: AssistantActionStatus
  /** JSON. */
  result: string | null
  /** Waiting, but its time is up or what it ships changed since it was asked. */
  stale: boolean
  createdAt: string
  pressedAt: string | null
}

export interface NewAssistantAction {
  id: string
  turnId: string
  kind: AssistantActionKind
  targetId: string
  input: string
  facts: string
  now: string
  expiresAt: string
}

/** A message with all its page shows of it. */
export interface AssistantTurnContent extends AssistantTurnRow {
  /** The workspace it was sent for, by slugs; null when that is gone, or not theirs to build in any more. */
  sentFor: AssistantSlugs | null
  /** Where the workflows it changed or asked about are, of those the person can open. */
  workflows: (AssistantSlugs & { id: string; projectName: string; workspaceName: string })[]
  /** Its rounds' `shown`, in order. */
  shown: string[]
  changes: AssistantChangeRow[]
  actions: AssistantActionRow[]
}

/** A workflow the person can open, with where it is by name. */
export interface AssistantNamesake {
  id: string
  name: string
  projectId: string
  project: string
  workspace: string
}

/** A conversation as its page shows it, oldest first. */
export interface AssistantChatContent {
  chat: AssistantChatRow
  turns: AssistantTurnContent[]
}

/** Of an editor's page: the chat to open there, and whether there may be one. */
export interface AssistantChatAbout {
  off: boolean
  /** The newest; with changes that wait, the one they were made in. */
  chatId: string | null
  /** Changes the Assistant proposed there wait for the person. */
  waiting: boolean
}

/** Which of a workflow's variables hold something, and where it is. */
export interface AssistantValuesRow {
  names: string[]
  organizationId: string
  projectId: string
  workspaceId: string
  canEdit: boolean
}

/** A workflow the person has a chat about, with where it is. */
export interface AssistantRecentRow {
  id: string
  name: string
  chatId: string
  project: string
  workspace: string
  projectName: string
  at: string
}

/** Something a message can point to with `@`. */
export interface AssistantMentionRow {
  kind: 'workflow' | 'function' | 'module'
  id: string
  name: string
}

/** A node of a workflow, or its trigger, to point to with `#`. */
export interface AssistantNodeRow {
  kind: 'node' | 'trigger'
  id: string
  name: string
  type: string
}

/** Where a message is asked: what can be used there is what it can point to. */
export interface AssistantMentionScope {
  userId: string
  projectId: string
  workspaceId: string | null
}

/** What a message can point to, by name: only what the person can open. */
export interface AssistantMentionStore {
  /** Workflows and Functions of the workspace or shared to its project, and published modules it can use; `except` is the workflow the message is about. */
  search(
    scope: AssistantMentionScope,
    options: { search: string; except?: string; limit: number },
  ): Promise<AssistantMentionRow[]>
  /** Those of `ids` that `search` would find. */
  find(scope: AssistantMentionScope, ids: readonly string[]): Promise<AssistantMentionRow[]>
  /** The nodes of the last save, those with code of their own first; none for a workflow they can't open. */
  nodes(
    person: AssistantPerson,
    workflowId: string,
    options: { search: string; limit: number },
  ): Promise<AssistantNodeRow[]>
}

/** Conversations with the Assistant: private to the person who holds them. */
export interface AssistantChatStore {
  /** The person's newest chat about the workflow, and whether their organization has the Assistant off. */
  latestAbout(person: AssistantPerson, workflowId: string): Promise<AssistantChatAbout>
  /** The workflows the person last had a chat about and can still open, the newest first; `project` (a slug) keeps to its own. */
  recent(
    person: AssistantPerson,
    options: { project?: string; limit: number },
  ): Promise<AssistantRecentRow[]>
  /** The names of a workflow's variables that hold something; null for one they can't open. */
  values(person: AssistantPerson, workflowId: string): Promise<AssistantValuesRow | null>
  get(person: AssistantPerson, chatId: string, now: string): Promise<AssistantChatContent | null>
  /**
   * What was said and done in it, as the model is sent it again: in order.
   * Past `max` characters the oldest long ones come without their content; the
   * newest long one always has it. That moves in large steps: each changes what a provider has cached.
   */
  rounds(person: AssistantPerson, chatId: string, max: number): Promise<AssistantRoundRow[]>
  /** The rounds of one message, as `shown` has them: in order. */
  roundsOf(person: AssistantPerson, turnId: string): Promise<string[]>
  /** Deletes what `rounds` left out: it is never sent again, and what a page shows of it stays. */
  letGo(chatId: string, rounds: readonly { turnId: string; seq: number }[]): Promise<void>
  /**
   * The same for all that was looked up and done in chats nobody wrote in since
   * `before`, and for whole chats about no workflow, which no page opens any
   * more. At most `limit` of each at a time; how many went.
   */
  trim(before: string, limit: number): Promise<number>
  /** `busy`: the conversation is still answering another message. `many`: others of the person are. */
  begin(
    person: AssistantPerson,
    turn: NewAssistantTurn,
  ): Promise<'begun' | 'busy' | 'many' | 'missing'>
  /**
   * False once the turn is no longer running: it was stopped. What it had
   * done by then is still kept, unless the conversation went on without it.
   */
  addRound(turnId: string, seq: number, round: AssistantRound, now: string): Promise<boolean>
  /**
   * Asks whether the work may go on; with `now` it also says that it does.
   * `model` is the revision of the organization's own model that answers, or
   * null for the instance's.
   */
  heard(
    turnId: string,
    now: string | null,
    model: string | null,
    session: string | null,
  ): Promise<AssistantTurnStanding>
  /**
   * Ends a running turn; one that already ended stays as it was. `last` is
   * kept either way, unless the conversation went on without it.
   */
  end(
    turnId: string,
    status: Exclude<AssistantTurnStatus, 'running'>,
    reason: string | null,
    now: string,
    last?: AssistantRound & { seq: number },
  ): Promise<void>
  /** Ends whatever the conversation is answering. */
  stop(person: AssistantPerson, chatId: string, now: string): Promise<boolean>
  /** Which workflow the turn's conversation is now about. */
  about(turnId: string, workflowId: string): Promise<AssistantSlugs | null>
  /** The workflows of the organization that have this one's name, itself included, of those the person can open. */
  namesakes(person: AssistantPerson, workflowId: string): Promise<AssistantNamesake[]>
}

export interface PressedAction {
  kind: AssistantActionKind
  /** The workflow's or item's project; null when it is no longer in the organization. */
  projectId: string | null
  input: string
}

/** Things the Assistant asked for that wait for the person's press. */
export interface AssistantActionStore {
  /** False when the workflow or item is gone, or the turn ended. */
  propose(action: NewAssistantAction): Promise<boolean>
  /**
   * The person's press: the action is theirs to carry out, once. Null when it
   * is not waiting, its time is up, what it ships changed since, the
   * conversation went on, or the Assistant was turned off.
   */
  press(person: AssistantPerson, id: string, now: string): Promise<PressedAction | null>
  cancel(person: AssistantPerson, id: string, now: string): Promise<boolean>
  /** Takes back what a message asked for, before it is pressed. */
  withdraw(turnId: string, targetId: string, kind: AssistantActionKind): Promise<void>
  settle(id: string, status: 'done' | 'failed', result: string): Promise<void>
  get(person: AssistantPerson, id: string, now: string): Promise<AssistantActionRow | null>
}

/** A draft as an undo puts it back. */
export interface KeptDraft {
  version: {
    id: string
    version: number
    ir: string
    createdBy: string | null
    createdAt: string
    locked: number
  } | null
  files: {
    id: string
    path: string
    source: string
    hash: string
    size: number
    createdAt: string
    updatedAt: string
  }[]
}

export interface UndoRead {
  workflowId: string
  state: AssistantUndoState
  content: KeptDraft
  /** Which press the row's content is from: the write is guarded on it. */
  claim: string | null
  /** The draft it would replace. */
  newest: { id: string; version: number } | null
  /** Who saved the draft last, when it changed since. */
  changedByName: string | null
  current: boolean
  /** Its version went out or was locked since, or is not the only one made since. */
  held: boolean
}

/** Drafts kept from before the Assistant changed them. */
export interface AssistantUndoStore {
  /** The drafts kept for one turn. */
  ofTurn(turnId: string): Promise<{ id: string; workflowId: string; workflowName: string }[]>
  read(person: AssistantPerson, id: string): Promise<UndoRead | null>
  /**
   * Swaps the draft with the kept one, in one unit. False when the draft
   * changed, was deployed, or was put back by another press since `read`.
   */
  swap(
    person: AssistantPerson,
    id: string,
    read: UndoRead,
    follows: { uses: { slugs: string[]; nodeItemIds: string[] }; calls: string[] },
    claim: string,
    now: string,
  ): Promise<boolean>
}

/** What the Assistant would change in a workflow for one person, beside the workflow itself. */
export interface AssistantProposalRow {
  /** The message that last changed it; null once its chat is gone. */
  turnId: string | null
  /** What differs from the workflow: JSON, the API's own. */
  content: string
  /** The changes by name, as a chat lists them: JSON. */
  changes: string
  /** What a write is guarded on. */
  revision: string
}

export interface AssistantProposalRead {
  /** The workflow had no version before this message: what it does is written at once, not proposed. */
  direct: boolean
  proposal: AssistantProposalRow | null
}

export interface AssistantProposalWrite extends AssistantProposalRow {
  workflowId: string
  userId: string
  updatedAt: string
  /** The revision it was worked out from; null when there was none. */
  opened: string | null
  /** Only while its message is still being answered. */
  whileRunning: boolean
}

export interface AssistantProposalOfChat {
  workflowId: string
  workflowName: string
  /** Slugs. */
  project: string
  workspace: string
  turnId: string | null
  changes: string
  revision: string
}

/** Changes the Assistant proposes, one row per person and workflow: private to that person. */
export interface AssistantProposalStore {
  read(userId: string, workflowId: string, turnId: string | null): Promise<AssistantProposalRead>
  /** False when it changed since `opened`, or its message was stopped. */
  write(write: AssistantProposalWrite): Promise<boolean>
  /** Those the conversation made, and those waiting in the workflow it is about. */
  ofChat(person: AssistantPerson, chatId: string): Promise<AssistantProposalOfChat[]>
}
