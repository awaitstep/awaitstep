import { nanoid } from 'nanoid'
import { z } from 'zod'
import type { AssistantActionKind } from '@awaitstep/ir'
import type { AssistantNamesake, DatabaseAdapter } from '@awaitstep/db'
import type { AssistantCaller } from '../lib/assistant-call.js'
import { apiPath, type McpTool, type ToolContext } from '../mcp/tools/tool.js'
import { errorForLog } from '../lib/log-error.js'
import { createLogger } from '../lib/logger.js'
import { actionFacts, publishFacts, shownFacts, type ActionInput, type Facts } from './facts.js'
import { installFacts } from './install-nodes.js'
import { wouldLose } from './library-changes.js'
import type { AnswerPart, ToolAnswer } from './model/types.js'
import { isWaiting } from './proposal/stored.js'
import { outOfReach, type Reach } from './reach.js'
import type { AssistantRuntime } from './runtime.js'
import { WAITING_TOOLS } from './tools.js'
import { names, saidWhere, whichAnswer, workflowTouched } from './which-workflow.js'

const log = createLogger('assistant')

export type ToolCall = Extract<AnswerPart, { type: 'call' }>

/** Which workflows a call's answer says it made or changed. */
const CHANGES_WORKFLOW = new Set([
  'save_workflow',
  'write_project_file',
  'delete_project_file',
  'commit_project_files',
  'use_shared_variables',
])

export interface ToolRun {
  answer: ToolAnswer
  /** The workflow it made or changed. */
  workflowId?: string
  /** Not done: the workflows of that name the person has to choose from. */
  which?: string[]
}

export interface ToolRunner {
  db: DatabaseAdapter
  runtime: AssistantRuntime
  caller: AssistantCaller & { turnId: string }
  /** The workspace the message was sent from, or picked for it. */
  workspaceId: string | null
  context: ToolContext
  /** The same calls without what waits: on the workflow as it is saved. */
  callSaved: ToolContext['callApi']
  /** The person's words in this message. */
  said: string
  /** The workflows that need no asking which: the one open, those the chat worked on or made, and those just chosen from. */
  known: Set<string>
  reach: Reach
  /** The hashes of the Library files this chat wrote. */
  wrote: Set<string>
  /** The workflows a “Test it” waits for that this message asked. */
  tested: Set<string>
}

const WAITS =
  'The person now sees a button for this. Nothing happened yet, and nothing will until they press it. End your answer; don’t call this again.'

const DECIDE_FIRST =
  'The person has changes of yours in this workflow to keep or discard. A deploy or a run only takes what they kept: tell them to decide on those first.'

const UNREAD_SAVE =
  'This workflow already has a version. Read it with get_workflow_graph and save with its graphHash.'

/** Runs one tool call the model made. What it wrote is checked first; whatever goes wrong is an answer, never a throw. */
export async function runToolCall(runner: ToolRunner, call: ToolCall): Promise<ToolRun> {
  const said = (text: string, isError = false): ToolAnswer => ({
    id: call.id,
    name: call.name,
    text: cut(text, runner.runtime.limits.toolAnswer),
    isError,
  })
  const tool = runner.runtime.tools.find((t) => t.name === call.name)
  if (!tool) return { answer: said(`There is no tool ${call.name}.`, true) }
  const input = z.object(tool.input).safeParse(call.input)
  if (!input.success) return { answer: said(z.prettifyError(input.error), true) }
  const args = input.data as Record<string, unknown>
  // Left out, it would be made in the project's oldest one, not where the person is.
  if (tool.name === 'create_workflow' && !args['workspaceId'] && runner.workspaceId) {
    args['workspaceId'] = runner.workspaceId
  }
  // Left out, everyone in the project could read it: only when that is asked for.
  if (tool.name === 'create_library_item' && !args['workspaceId'] && runner.workspaceId) {
    const { said: words, project } = runner.reach
    if (!names(words, 'project') && !names(words, project)) args['workspaceId'] = runner.workspaceId
  }
  try {
    const known = [args['id'], args['workflowId']].some((id) => runner.known.has(String(id)))
    const which = await namesakesToAsk(runner, tool, args)
    if (which) {
      const text = whichAnswer(which, runner.caller.projectId)
      return { answer: said(text, true), which: which.map(({ id }) => id) }
    }
    const { db, caller, reach } = runner
    const refusal =
      (await outOfReach(db, caller.userId, reach, tool.name, args, known)) ??
      (tool.name === 'write_library_file'
        ? await wouldLose(runner.context.callApi, args as never, runner.wrote)
        : null)
    if (refusal) return { answer: said(refusal, true) }
    if (Object.hasOwn(WAITING_TOOLS, tool.name)) {
      const refused = await propose(runner, tool, args as unknown as ActionInput)
      return { answer: said(refused ?? WAITS, refused !== null) }
    }
    if (tool.name === 'save_workflow' && !args['baseGraphHash'] && (await hasVersion(runner, args)))
      return { answer: said(UNREAD_SAVE, true) }
    const result = await tool.run(args as never, runner.context)
    const text = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n')
    const workflowId = result.isError ? undefined : changedWorkflow(tool.name, args, text)
    if (workflowId) await changed(runner, workflowId)
    if (tool.name === 'write_library_file' && !result.isError) {
      runner.wrote.add((JSON.parse(text) as { hash: string }).hash)
    }
    return { answer: said(text, result.isError ?? false), ...(workflowId && { workflowId }) }
  } catch (error) {
    log.error('A tool of the Assistant failed', { tool: tool.name, ...errorForLog(error) })
    return { answer: said('It failed on the server.', true) }
  }
}

/** A test the person was asked for is of what they could look at then, not of what came after. */
async function changed({ runtime, caller, known, tested }: ToolRunner, workflowId: string) {
  known.add(workflowId)
  if (!tested.delete(workflowId)) return
  await runtime.store.assistantActions.withdraw(caller.turnId, workflowId, 'test')
}

/** Every workflow of the name, when the call would touch one of several and nothing says which was meant. */
async function namesakesToAsk(
  { runtime, caller, said, known }: ToolRunner,
  tool: McpTool,
  args: Record<string, unknown>,
): Promise<AssistantNamesake[] | null> {
  const id = workflowTouched(tool.name, args)
  if (id === null || known.has(id)) return null
  const namesakes = await runtime.store.assistantChats.namesakes(caller, id)
  // One that isn't among them is not theirs to see: the call itself says so.
  const clear =
    namesakes.length < 2 || !namesakes.some((n) => n.id === id) || saidWhere(said, id, namesakes)
  if (!clear) return namesakes
  known.add(id)
  return null
}

/** Puts what the model asked for in front of the person; answers why it can't be asked. */
async function propose(
  { db, runtime, caller, context, callSaved, tested, workspaceId }: ToolRunner,
  tool: McpTool,
  input: ActionInput,
): Promise<string | null> {
  const kind = WAITING_TOOLS[tool.name]!
  if (kind === 'deploy' || kind === 'run') {
    const { assistantProposals } = runtime.store
    const { proposal, direct } = await assistantProposals.read(
      caller.userId,
      input.id,
      caller.turnId,
    )
    if (isWaiting(proposal)) return DECIDE_FIRST
    if (kind === 'deploy' && !input.versionId) {
      // What this message built is its own draft still; any other is the person's.
      const refused = await keepFiles(direct ? context.callApi : callSaved, input)
      if (refused) return refused
    }
  }
  const read = await factsOf(kind)
  if ('refused' in read) return read.refused
  const now = Date.now()
  const asked = await runtime.store.assistantActions.propose({
    id: nanoid(),
    turnId: caller.turnId,
    kind,
    // An install is of no workflow: it is kept under the project it was asked in.
    targetId: kind === 'install' ? caller.projectId : input.id,
    input: JSON.stringify({ ...input, ...read.input }),
    facts: JSON.stringify(shownFacts(read.facts)),
    now: new Date(now).toISOString(),
    expiresAt: new Date(
      now + (kind === 'test' ? runtime.limits.testWaits : runtime.limits.actionWaits),
    ).toISOString(),
  })
  if (asked && kind === 'test') tested.add(input.id)
  return asked ? null : 'Not found'

  function factsOf(asks: AssistantActionKind): Promise<Facts> {
    if (asks === 'publish') return publishFacts(context.callApi, input, workspaceId)
    if (asks !== 'install') return actionFacts(db, caller, asks, input, context.callApi)
    const ownerName = () => runtime.store.assistantSettings.ownerName(caller.organizationId)
    return installFacts(db, caller, input.nodeIds ?? [], ownerName, context.callApi)
  }
}

/**
 * A deploy saves file changes into a version first, which may be a new one:
 * done before asking, so the card names the version that goes out. Someone who
 * may not save, or a workflow without a version, is left to what the card reads.
 */
async function keepFiles(
  callApi: ToolContext['callApi'],
  input: ActionInput,
): Promise<string | null> {
  const res = await callApi(
    apiPath('/api/workflows/:id/versions/commit', { id: input.id }, input),
    { method: 'POST', body: {} },
  )
  if (res.ok || res.status === 403 || res.status === 404) return null
  const { error } = (await res.json().catch(() => ({}))) as { error?: string }
  return error ?? 'Its files couldn’t be saved into a version.'
}

async function hasVersion(runner: ToolRunner, args: Record<string, unknown>): Promise<boolean> {
  const res = await runner.context.callApi(
    apiPath('/api/workflows/:id/graph', { id: String(args['id']) }, args),
  )
  return res.ok && ((await res.json()) as { graphHash: string | null }).graphHash !== null
}

function changedWorkflow(
  tool: string,
  args: Record<string, unknown>,
  text: string,
): string | undefined {
  if (tool === 'create_workflow') return (JSON.parse(text) as { id?: string }).id
  return CHANGES_WORKFLOW.has(tool) ? String(args['id'] ?? args['workflowId']) : undefined
}

/** The first `max` characters, without the half of one cut in two (an emoji): stored as JSON, Postgres can't read that. */
export function startOf(text: string, max: number): string {
  return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '')
}

/** `text`, or its first `max` characters and a word that it goes on. */
export function cut(text: string, max: number): string {
  return text.length <= max ? text : `${startOf(text, max)}\n… (cut: ${text.length} characters)`
}
