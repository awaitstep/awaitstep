// The Assistant: the shapes its API answers and its pages draw.

/** What starts a chat, or says why it can't (`GET /assistant/status`). */
export interface AssistantStatus {
  /** Switched off for the organization. */
  off: boolean
  /** What can answer, by connection, the first connected first; none while no model is connected. */
  models: AssistantModelChoice[]
  /** The organization has providers of its own, and all of them are off. */
  providersOff: boolean
  /** Whether the viewer may connect a model, or turn the Assistant on. */
  canManage: boolean
  /** Someone who may, for a viewer who may not. */
  askName: string | null
}

/** Whether the first run offers to connect a model (`GET /assistant/first-model`). */
export interface AssistantFirstModel {
  offer: boolean
}

/** A model to answer with, as the message box names it. */
export interface AssistantModelChoice {
  /** The connected provider's id. Null for the instance's, which answers while the organization has none of its own. */
  id: string | null
  /** What that connection is called, or the instance's provider. */
  name: string
  /** The model itself, for a viewer who may change it or has more than one to pick from. */
  model: string | null
}

export interface AssistantProviderOption {
  id: string
  name: string
  /** The models it starts with; none when they have to be typed. */
  models: string[]
  /** Whether its address has to be typed. */
  needsAddress: boolean
  /** The page a key is made on. */
  keysUrl: string | null
}

/** A connected provider, with the models people can pick there. */
export interface AssistantModel {
  provider: string
  providerName: string
  /** The first answers unless another is picked. */
  models: string[]
  address: string | null
  hasKey: boolean
  /** Sent back with an edit, which is refused when the model changed since. */
  revision: string
}

/** A connected provider, for those who may turn it off. */
export interface AssistantSwitchedModel extends AssistantModel {
  /** Not to be used; its key and models are kept. */
  off: boolean
}

/** One of an organization's own providers, which can be there more than once. */
export interface AssistantOwnModel extends AssistantSwitchedModel {
  id: string
  /** Unique in the organization, whatever its case. */
  name: string
}

/** Settings, the Assistant tab: the organization's own, and what it falls back on. */
export interface AssistantSettings {
  off: boolean
  models: AssistantOwnModel[]
  /** The install has a model for organizations without their own, and it is on. */
  instanceModel: boolean
}

/** The periods Settings can show the tokens used of, in days. */
export const ASSISTANT_USAGE_DAYS = [7, 30, 90] as const
export type AssistantUsageDays = (typeof ASSISTANT_USAGE_DAYS)[number]

interface AssistantUsedTokens {
  /** Cached tokens included. Null when nothing was counted: the provider sent no counts. */
  input: number | null
  cached: number | null
  output: number | null
}

export interface AssistantModelUsage extends AssistantUsedTokens {
  /** Null for the instance's model. */
  connectionId: string | null
  /** What the connection is called, or was. */
  name: string
  provider: string
  model: string
  /** The connection is gone. */
  removed: boolean
}

export interface AssistantWorkflowUsage extends AssistantUsedTokens {
  /** Null for chats about no workflow. */
  workflowId: string | null
  /** Null when there is none, or it is gone. */
  name: string | null
  project: string | null
}

/** The most used first. */
export interface AssistantUsage<Row> {
  data: Row[]
  /** There are more than it answers. */
  more: boolean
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
  /** The provider was switched off meanwhile, or they all are. */
  | 'provider-off'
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
  /** By name, where it is: the first time a chat changes a workflow the person wasn't in. */
  where?: { project: string; workspace: string }
}

export interface AssistantUndo {
  id: string
  workflowId: string
  workflowName: string
  undone: boolean
  /** The workflow is still as this message, or its undo, left it. */
  current: boolean
}

/**
 * `variables` hands shared variables to a workflow; `publish` is of a Library
 * item; `install` puts marketplace nodes in the organization.
 */
export type AssistantActionKind =
  'deploy' | 'run' | 'test' | 'take-down' | 'delete' | 'variables' | 'publish' | 'install'

/** What a card says, all read by the server; only `input` is the model's, and shown as such. */
export interface AssistantActionFacts {
  /** The workflow's, the Library item's, or the organization's an install is for. */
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
  /** The names of the secrets the code of a test can read. */
  secrets?: string[]
  /** The version a publish makes, as its item numbers them. */
  publishes?: string
  /** The files that differ from the newest published version, `since`; without that, it is the first. */
  changed?: string[]
  since?: string
  /** Where its code is read: the item, of the message's workspace or of the project. */
  code?: { item: string; ofProject: boolean }
  /** How many workflows and Library items use what is published. */
  usedBy?: number
  /** The marketplace nodes an install puts in. */
  nodes?: { id: string; name: string }[]
}

export interface AssistantAction {
  id: string
  kind: AssistantActionKind
  /** Null for a Library item's and an install. */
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
  /** The ids of the nodes that could not be installed; the others were. */
  failedNodes?: string[]
  runId?: string
  /** A test's: where its run is followed. */
  test?: {
    sessionId: string
    instanceId: string | null
    passed: boolean
    done: boolean
    /** It ran Steppy’s version, with changes that were not kept yet. */
    proposed?: boolean
  }
}

/** A secret or variable a workflow needs: the person adds it in its Variables, never the model. */
export interface AssistantVariableAsk {
  name: string
  workflowId: string
  workflowName: string
  /** An ordinary value, readable as it is typed, starting as this; absent for a secret. */
  plain?: { value: string }
}

/** Which values a workflow has, and what it takes to add one (`GET /assistant/workflows/:id/values`). */
export interface AssistantWorkflowValues {
  /** The names of its variables that hold something. */
  names: string[]
  organizationId: string
  projectId: string
  workspaceId: string
  /** Whether the viewer may add one. */
  canEdit: boolean
}

/** What the page sent in place of typed words. */
export type AssistantNote =
  | { kind: 'continue' }
  /** Every value an answer asked for is saved with its workflow: the names of the secrets, and of the ordinary variables. */
  | { kind: 'saved'; secrets: string[]; plain: string[] }

/** Something the person points to in a message: `@` a workflow, Function or Library module, `#` a node of the open workflow or its trigger. */
export interface AssistantMention {
  kind: 'workflow' | 'function' | 'module' | 'node' | 'trigger'
  /** The node's own id for a node; for the trigger, `trigger`. */
  id: string
  name: string
}

/** What a message box offers to point to (`GET /assistant/mentions`, `GET /assistant/workflows/:id/nodes`). */
export interface AssistantMentionOption extends AssistantMention {
  /** A node's type. */
  type?: string
}

/** A file, or lines of it, that a message is about. */
export interface AssistantCodeLines {
  path: string
  /** What the file is called on screen. */
  name: string
  /** Left out for the whole file. */
  lines?: { from: number; to: number }
}

/** The same as it is sent. */
export interface AssistantCodePiece extends AssistantCodeLines {
  /** The node whose code the file is. */
  nodeId?: string
  /** The lines as they were on screen; left out for the whole file, or when too long. */
  text?: string
}

/** One thing done on the way to an answer: a tool used, or what was written before the next. */
export type AssistantStep = { tool: string } | { text: string }

/** A message, and what the Assistant did about it. */
export interface AssistantTurn {
  id: string
  text: string
  note: AssistantNote | null
  /** What its `@` and `#` names point to. */
  mentions: Pick<AssistantMention, 'kind' | 'name'>[]
  /** The code it was sent with. */
  code: AssistantCodeLines[]
  state: AssistantTurnState
  reason: AssistantReason | null
  answer: string
  /** How many seconds it worked; null while it does, and when it answered at once. */
  worked: number | null
  changes: AssistantChangeList[]
  /** A shared Library item was changed: Undo leaves it as it is. */
  libraryChanged: boolean
  undo: AssistantUndo[]
  actions: AssistantAction[]
  asks: AssistantVariableAsk[]
  /** A deploy needs an account, and there is none. */
  needsAccount: boolean
}

/** One change Steppy proposes: a node with its connections, or a file. It is kept or discarded whole. */
export interface AssistantProposedChange {
  id: string
  /** `layout`: only where the nodes sit. `settings`: what the whole workflow declares. */
  kind: 'node' | 'file' | 'layout' | 'settings'
  /** The node's id or the file's path; empty for the others. */
  ref: string
  name: string
  change: 'new' | 'changed' | 'removed'
  state: 'waiting' | 'kept' | 'discarded'
  /** Of `settings`: each one that would change, as it is and as it would be. Null for none. */
  settings?: { name: string; before: string | null; after: string | null }[]
}

/** What Steppy would change in a workflow, for the person it works for: nothing of it is saved until they keep it. */
export interface AssistantProposal {
  workflowId: string
  workflowName: string
  /** Slugs. */
  project: string
  workspace: string
  /** The message that last changed it; null once that chat is gone. */
  turnId: string | null
  /** Sent back with a press, which is refused when the proposal changed since. */
  revision: string
  changes: AssistantProposedChange[]
}

/** The same workflow as an editor shows it, with everything that waits laid over it. */
export interface AssistantProposedDraft {
  revision: string
  /** The saved graph it was laid over. */
  graphHash: string
  /** The document as JSON text, without its files. */
  ir: string
  /** The files that would change; a null source is a file that would go. */
  files: { path: string; source: string | null }[]
  /** Only those that wait. */
  changes: AssistantProposedChange[]
}

/** Why a press on some of the changes did nothing. */
export type AssistantProposalRefusal =
  /** They only work, or can only go, together with these. */
  | { problem: 'needs'; needs: { id: string; name: string }[] }
  /** The person changed these too since. */
  | { problem: 'edited'; edited: string[] }
  /** The proposal, or the workflow, is no longer what the press was about. */
  | { problem: 'changed' }

/** What a chat is about, and where that is. */
export interface AssistantChatWorkflow {
  id: string
  name: string
  /** Slugs. */
  project: string
  workspace: string
}

export interface AssistantChatTokens {
  /** Cached tokens included. */
  input: number
  /** Null when no provider said. */
  cached: number | null
  output: number
}

export interface AssistantChat {
  id: string
  title: string
  workflow: AssistantChatWorkflow | null
  /** What its answers used; null while nothing was counted. */
  tokens: AssistantChatTokens | null
  /** Where its last message was sent for, by slugs; null when they can't build there any more. */
  place: { project: string; workspace: string } | null
  /** Where the workflows it changed or asked about are, by id; without those gone or out of the viewer's sight. */
  workflows: Record<string, { project: string; workspace: string }>
  turns: AssistantTurn[]
  /** The changes its person has to decide on, or just did. */
  proposals: AssistantProposal[]
}

/** A workflow the viewer has a chat about, to go on with (`GET /assistant/recent`). */
export interface AssistantRecent {
  id: string
  name: string
  chatId: string
  /** Slugs. */
  project: string
  workspace: string
  projectName: string
  /** When the chat last went on. */
  at: string
}

/** What to call the first project, by its first message; null for the default (`POST /assistant/place-names`). */
export interface AssistantPlaceNames {
  project: string | null
  workspace: string | null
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

/** The most things a message points to, and the most pieces of code it goes with. */
export const ASSISTANT_MENTIONS_MAX = 20
export const ASSISTANT_PIECES_MAX = 10
/** The most characters of code a message carries: every later message sends them again. */
export const ASSISTANT_CODE_MAX = 10_000
/** As many as a list of things to point to holds; fewer means that is all of them. */
export const ASSISTANT_MENTIONS_SHOWN = 20

/** The most the name of a connected provider may hold. */
export const ASSISTANT_NAME_MAX = 60

/** How people know a provider: a service without an address of its own goes by the host it is on. */
export function assistantProviderName(name: string, typedAddress: string | null): string {
  if (typedAddress === null) return name
  try {
    return new URL(typedAddress).host || name
  } catch {
    return name
  }
}

/** Whether two connected providers would go by one name. */
export function isAssistantName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

/** The name a provider is connected under unless someone types one: its own, or "Anthropic 2" when that is taken. */
export function freeAssistantName(own: string, taken: readonly string[]): string {
  const base = own.slice(0, ASSISTANT_NAME_MAX - 4)
  let name = base
  for (let n = 2; taken.some((each) => isAssistantName(each, name)); n++) name = `${base} ${n}`
  return name
}
