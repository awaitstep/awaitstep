import { contentHash } from '@awaitstep/codegen'
import { assistantProviderName } from '@awaitstep/ir'
import type { AssistantModelSecrets, AssistantUse, DatabaseAdapter } from '@awaitstep/db'
import type { McpTool } from '../mcp/tools/tool.js'
import { assistantInstructions } from './instructions.js'
import { proposalView, type DraftView } from './proposal/draft-view.js'
import { modelClient } from './model/client.js'
import { ASSISTANT_PROVIDERS, type AssistantProvider } from './model/providers.js'
import type { ModelClient, ModelTarget } from './model/types.js'
import { assistantTools, modelTool } from './tools.js'

export interface AssistantLimits {
  /** Times the model may use tools for one message. */
  rounds: number
  /** Messages one person may send a minute. */
  messagesPerMinute: number
  /** Answers one person may have going at once, in all their chats. */
  answersAtOnce: number
  /** The most characters of one tool's answer the model is sent. */
  toolAnswer: number
  /** The same, of all answers to one round of calls. */
  roundAnswers: number
  /** The same, of what the model writes itself in one round, its own form of it included. */
  roundWrites: number
  /** The same, in all rounds of one message. */
  turnWrites: number
  /** Tool calls carried out of one round. */
  roundCalls: number
  /** The same, of a conversation's earlier messages with what was done for them: the oldest work is left out. */
  history: number
  /** How long a button waits for its press, in ms. */
  actionWaits: number
  /** The same for a test, which people press after they looked at the changes. */
  testWaits: number
}

const LIMITS: AssistantLimits = {
  rounds: 25,
  messagesPerMinute: 20,
  answersAtOnce: 3,
  toolAnswer: 120_000,
  roundAnswers: 300_000,
  // Two files of the largest size, written out twice: a row of D1 holds no more.
  roundWrites: 1_500_000,
  turnWrites: 5_000_000,
  roundCalls: 40,
  history: 240_000,
  actionWaits: 10 * 60_000,
  testWaits: 24 * 60 * 60_000,
}

type StoreName =
  | 'assistantSettings'
  | 'assistantChats'
  | 'assistantActions'
  | 'assistantUndo'
  | 'assistantProposals'
  | 'assistantUsage'

/** What the Assistant is made of; an entry point replaces any part. */
export interface AssistantOptions {
  /** The providers people can choose from. */
  providers?: readonly AssistantProvider[]
  /** Sends one request to a model. */
  client?: ModelClient
  /** What it can do; those that act outside AwaitStep wait for a press. `MCP_TOOLS` when absent. */
  tools?: readonly McpTool[]
  instructions?: string
  limits?: Partial<AssistantLimits>
  /** Where settings, chats, pending actions, undo copies, proposals and what was used are kept; the app's database when absent. */
  store?: Partial<Pick<DatabaseAdapter, StoreName>>
  /** The database its calls work on: what it changes there is proposed, not saved. */
  draftView?: DraftView
  /** The fetch for the instance's own model, which may be on a private address; the runtime's when absent. */
  instanceFetch?: typeof fetch
}

export interface AssistantRuntime {
  providers: readonly AssistantProvider[]
  client: ModelClient
  tools: readonly McpTool[]
  modelTools: ReturnType<typeof modelTool>[]
  instructions: string
  /** Names the instructions and tools: an answer is only sent back as written to the same ones. */
  setup: string
  limits: AssistantLimits
  store: Pick<DatabaseAdapter, StoreName>
  draftView: DraftView
  instanceFetch: typeof fetch
}

export function createAssistantRuntime(
  db: DatabaseAdapter,
  options: AssistantOptions = {},
): AssistantRuntime {
  const tools = assistantTools(options.tools)
  const modelTools = tools.map(modelTool)
  const instructions = options.instructions ?? assistantInstructions()
  const assistantProposals = options.store?.assistantProposals ?? db.assistantProposals
  return {
    providers: options.providers ?? ASSISTANT_PROVIDERS,
    client: options.client ?? modelClient,
    tools,
    modelTools,
    instructions,
    setup: contentHash(JSON.stringify([instructions, modelTools])),
    limits: { ...LIMITS, ...options.limits },
    store: {
      assistantSettings: options.store?.assistantSettings ?? db.assistantSettings,
      assistantChats: options.store?.assistantChats ?? db.assistantChats,
      assistantActions: options.store?.assistantActions ?? db.assistantActions,
      assistantUndo: options.store?.assistantUndo ?? db.assistantUndo,
      assistantProposals,
      assistantUsage: options.store?.assistantUsage ?? db.assistantUsage,
    },
    draftView: options.draftView ?? proposalView(assistantProposals),
    instanceFetch: options.instanceFetch ?? ((input, init) => fetch(input, init)),
  }
}

/** What the instance's own model is called: an address of its own is for who runs it to know. */
export function instanceName(provider: AssistantProvider, address: string | null): string {
  return provider.address === null ? 'The instance’s model' : providerName(provider, address)
}

/** How people know it: a service without an address of its own goes by the host it is on. */
export function providerName(provider: AssistantProvider, address: string | null): string {
  return assistantProviderName(provider.name, provider.address === null ? address : null)
}

/**
 * Where the requests of a connected provider's model go: `wanted` while it is
 * one of its models, else the first. Null when the provider is no longer offered.
 */
export function modelTarget(
  providers: readonly AssistantProvider[],
  model: Pick<AssistantModelSecrets, 'provider' | 'models' | 'address' | 'key' | 'revision'>,
  wanted?: string,
): ModelTarget | null {
  const provider = providers.find((p) => p.id === model.provider)
  const address = provider?.address ?? model.address
  const name = model.models.find((each) => each === wanted) ?? model.models[0]
  if (!provider || !address || !name) return null
  return { provider, address, model: name, key: model.key, revision: model.revision }
}

export type ChosenModel =
  | {
      target: ModelTarget
      fetch: typeof fetch
      /** The organization's own, not the instance's. */
      own: boolean
      /** What its use is counted under. */
      connection: AssistantUse['connection']
    }
  | { problem: 'off' | 'provider-off' | 'no-model' | 'key'; providerName?: string }

/**
 * The model that answers for an organization: its own (the one picked, else the
 * first of that provider, else the first of all that are on), else the instance's.
 */
export async function chooseModel(
  runtime: AssistantRuntime,
  organizationId: string,
  picked: { modelId?: string; model?: string },
  sources: {
    instanceModel: () => Promise<AssistantModelSecrets | null>
    /** Refuses private addresses: an organization's own address must not reach into the server's network. */
    publicFetch: typeof fetch
  },
): Promise<ChosenModel> {
  const own = await runtime.store.assistantSettings.forUse(organizationId, picked.modelId)
  if (own.off) return { problem: 'off' }
  // Not the instance's instead: that would send their work to a provider they didn't choose.
  if (own.providersOff) return { problem: 'provider-off' }
  const model = own.model ?? (await sources.instanceModel())
  if (!model) return { problem: 'no-model' }
  // A name only counts with the provider it was picked at.
  const wanted = own.model?.id === picked.modelId ? picked.model : undefined
  const target = modelTarget(runtime.providers, model, wanted)
  if (!target) return { problem: 'no-model' }
  const name = own.model?.name ?? instanceName(target.provider, model.address)
  if (!model.readable) return { problem: 'key', providerName: name }
  const connection = { id: own.model?.id ?? null, name, provider: target.provider.id }
  return own.model
    ? { target, fetch: sources.publicFetch, own: true, connection }
    : { target, fetch: runtime.instanceFetch, own: false, connection }
}
