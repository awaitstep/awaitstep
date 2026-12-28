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

export interface AssistantOrgSettings {
  off: boolean
  /** The first connected first. */
  models: (AssistantModelRow & { id: string; off: boolean })[]
}

export interface AssistantInUse {
  off: boolean
  model: (AssistantModelSecrets & { id: string }) | null
  providersOff: boolean
}

/** The providers an organization's Assistant can use, each once, with its models. */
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
  /** `connected` when that provider, at that address, already is; `off` when it is, and is off. */
  addModel(
    organizationId: string,
    id: string,
    write: AssistantModelWrite,
  ): Promise<'added' | 'connected' | 'off'>
  /** False when the model changed since `opened`, or another one is already at that address. */
  editModel(organizationId: string, id: string, write: AssistantModelWrite): Promise<boolean>
  /** False when the model changed since `opened`. */
  removeModel(organizationId: string, id: string, opened: string): Promise<boolean>
  setOff(organizationId: string, off: boolean): Promise<void>
  /** Which provider that is; null when it is not there. */
  setModelOff(
    organizationId: string,
    id: string,
    off: boolean,
  ): Promise<{ provider: string; address: string | null } | null>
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

export interface AssistantRound {
  /** JSON. */
  content: string
  nativeFor: string | null
  native: string | null
  /** What the page shows of it: JSON. */
  shown: string
}

/** A stored round as the model is sent it again. */
export interface AssistantRoundRow {
  turnId: string
  seq: number
  /** JSON; null when it is left out to keep the conversation short. */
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
  chatId: string | null
}

/** Conversations with the Assistant: private to the person who holds them. */
export interface AssistantChatStore {
  /** The person's newest chat about the workflow, and whether their organization has the Assistant off. */
  latestAbout(person: AssistantPerson, workflowId: string): Promise<AssistantChatAbout>
  get(person: AssistantPerson, chatId: string, now: string): Promise<AssistantChatContent | null>
  /**
   * What was said and done in it, as the model is sent it again: in order.
   * Past `max` characters the oldest long ones come without their content; the
   * newest long one always has it. That moves in large steps: each changes what a provider has cached.
   */
  rounds(person: AssistantPerson, chatId: string, max: number): Promise<AssistantRoundRow[]>
  /** The rounds of one message, as `content` has them: in order. */
  roundsOf(person: AssistantPerson, turnId: string): Promise<string[]>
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
   * Says the work goes on, and asks whether it may. `model` is the revision of
   * the organization's own model that answers, or null for the instance's.
   */
  heard(turnId: string, now: string, model: string | null): Promise<AssistantTurnStanding>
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
