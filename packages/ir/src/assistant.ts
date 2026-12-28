// The Assistant: the shapes its API answers and its pages draw.

/** What starts a chat, or says why it can't (`GET /assistant/status`). */
export interface AssistantStatus {
  /** Switched off for the organization. */
  off: boolean
  /** The provider that answers, by name; null while no model is connected. */
  provider: string | null
  /** The model itself, for a viewer who may change it. */
  model: string | null
  /** Whether the viewer may connect a model, or turn the Assistant on. */
  canManage: boolean
  /** Someone who may, for a viewer who may not. */
  askName: string | null
}

export interface AssistantProviderOption {
  id: string
  name: string
  /** The model used unless another is typed; null when one has to be typed. */
  model: string | null
  /** Whether its address has to be typed. */
  needsAddress: boolean
  /** The page a key is made on. */
  keysUrl: string | null
}

export interface AssistantModel {
  provider: string
  providerName: string
  model: string
  address: string | null
  hasKey: boolean
  keySetByName: string | null
  keySetAt: string | null
  /** Sent back with an edit, which is refused when the model changed since. */
  revision: string
}

/** Settings, the Assistant tab: the organization's own, and what it falls back on. */
export interface AssistantSettings {
  off: boolean
  model: AssistantModel | null
  /** The install has a model for organizations without their own. */
  instanceModel: boolean
}

/** Why an answer did not finish. */
export type AssistantReason =
  /** The person pressed Stop. */
  | 'stopped'
  /** Nobody was there to answer: the tab closed, or the server stopped. */
  | 'closed'
  /** It used all the steps one message gets. */
  | 'limit'
  | 'key'
  | 'credit'
  | 'model'
  | 'no-tools'
  | 'too-long'
  | 'busy'
  | 'cut'
  /** The model declined to answer. */
  | 'refused'
  /** Switched off, or its model removed, meanwhile. */
  | 'off'
  | 'no-model'
  | 'error'

export type AssistantTurnState = 'running' | 'done' | 'stopped' | 'failed'

/** A step or file one message changed in a workflow. */
export interface AssistantChangeList {
  workflowId: string
  workflowName: string
  added: { id: string; name: string }[]
  changed: { id: string; name: string }[]
  removed: string[]
  files: string[]
}

export interface AssistantUndo {
  id: string
  workflowId: string
  workflowName: string
  undone: boolean
  /** The workflow is still as this message, or its undo, left it. */
  current: boolean
}

/** `variables` hands shared variables to a workflow; `publish` is of a Library item. */
export type AssistantActionKind =
  'deploy' | 'run' | 'test' | 'take-down' | 'delete' | 'variables' | 'publish'

/** What a card says, all read by the server; only `input` is the model's, and shown as such. */
export interface AssistantActionFacts {
  /** The workflow's, or the Library item's. */
  name: string
  isFunction: boolean
  /** The version a deploy sends. */
  version?: number
  /** The account's name. */
  account?: string
  /** Whether what it deploys starts by itself. */
  scheduled?: boolean
  versions?: number
  runs?: number
  /** What a run or test is sent, as JSON to read before the press. */
  input?: string
  /** The shared variables it hands over. */
  variables?: { name: string; secret: boolean }[]
  /** The version a publish makes, as its item numbers them. */
  publishes?: string
  /** How many workflows and Library items use what is published. */
  usedBy?: number
}

export interface AssistantAction {
  id: string
  kind: AssistantActionKind
  /** Null for a Library item's. */
  workflowId: string | null
  facts: AssistantActionFacts
  status: 'waiting' | 'working' | 'done' | 'failed' | 'cancelled'
  /** Waiting, but too late: its time is up, or what it ships changed. */
  stale: boolean
  /** Set once carried out. */
  result: AssistantActionResult | null
}

export interface AssistantActionResult {
  /** Why it failed, as the page that does the same says it. */
  error?: string
  runId?: string
  /** A test's: where its run is followed. */
  test?: { sessionId: string; instanceId: string | null; passed: boolean; done: boolean }
}

/** A secret the Assistant needs: typed into a field of its own, never into the chat. */
export interface AssistantSecretAsk {
  name: string
  workflowId: string
  workflowName: string
  /** Where that workflow is, and so where the secret is saved. */
  workspaceId: string
}

/** What the page sent in place of typed words. */
export type AssistantNote = { kind: 'continue' } | { kind: 'secret-saved'; name: string }

/** A message, and what the Assistant did about it. */
export interface AssistantTurn {
  id: string
  text: string
  note: AssistantNote | null
  state: AssistantTurnState
  reason: AssistantReason | null
  answer: string
  changes: AssistantChangeList[]
  /** A shared Library item was changed: Undo leaves it as it is. */
  libraryChanged: boolean
  undo: AssistantUndo[]
  actions: AssistantAction[]
  secrets: AssistantSecretAsk[]
  /** A deploy needs an account, and there is none. */
  needsAccount: boolean
}

/** What a chat is about, and where that is. */
export interface AssistantChatWorkflow {
  id: string
  name: string
  /** Slugs. */
  project: string
  workspace: string
}

export interface AssistantChat {
  id: string
  title: string
  workflow: AssistantChatWorkflow | null
  /** Where its last message was sent for, by slugs; null when that can't be opened any more. */
  place: { project: string; workspace: string } | null
  /** Where the workflows it changed or asked about are, by id; without those gone or out of the viewer's sight. */
  workflows: Record<string, { project: string; workspace: string }>
  turns: AssistantTurn[]
}

/** A row of Your chats. */
export interface AssistantChatItem {
  id: string
  title: string
  /** Null when it is about none, or that is gone. */
  workflow: AssistantChatWorkflow | null
  updatedAt: string
}

/** What `POST /assistant/messages` streams, by event name. */
export interface AssistantEvents {
  /** The message was taken. */
  begun: { chatId: string; turnId: string }
  /** More of the answer. */
  text: { text: string }
  /** It works with a tool now: what was written so far was on the way, not the answer. */
  doing: { tool: string }
  /** It made a workflow, or changed its draft; with the slugs of where that is. */
  workflow: { id: string; project: string; workspace: string }
  /** It has ended: read the chat for how. */
  ended: { state: AssistantTurnState; reason: AssistantReason | null }
}

/** The most a message may hold. */
export const ASSISTANT_MESSAGE_MAX = 20_000
