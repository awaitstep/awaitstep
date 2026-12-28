import { Hono, type Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import { nanoid } from 'nanoid'
import { z } from 'zod'
import {
  ASSISTANT_CODE_MAX,
  ASSISTANT_MENTIONS_MAX,
  ASSISTANT_MENTIONS_SHOWN,
  ASSISTANT_MESSAGE_MAX,
  ASSISTANT_PIECES_MAX,
  ENV_VAR_NAME,
  inheritedWorkspaceRole,
  isOrgAdmin,
  type AssistantEvents,
  type AssistantFirstModel,
  type AssistantMentionOption,
  type AssistantPlaceNames,
  type AssistantRecent,
  type AssistantStatus,
  type AssistantWorkflowValues,
} from '@awaitstep/ir'
import type { AssistantMentionScope, AssistantPerson, AssistantTurnStanding } from '@awaitstep/db'
import type { AssistantCaller } from '../lib/assistant-call.js'
import { assistantCallApi, type FetchApp } from '../assistant/api-calls.js'
import { turnChanges } from '../assistant/changes.js'
import {
  modelMessages,
  noteText,
  sinceLast,
  userMessage,
  type TurnPlace,
} from '../assistant/conversation.js'
import { workflowFor } from '../assistant/facts.js'
import { namePlace } from '../assistant/name-place.js'
import { GONE, pressResult, type StoredResult } from '../assistant/press.js'
import { runToolCall } from '../assistant/run-tool.js'
import {
  chooseModel,
  instanceName,
  providerName,
  type AssistantRuntime,
} from '../assistant/runtime.js'
import { askedFor, wroteFiles } from '../assistant/shown.js'
import { askedWhich, workedOn } from '../assistant/which-workflow.js'
import { DEAD_AFTER_MS, runTurn } from '../assistant/turn.js'
import { WAITING_TOOLS } from '../assistant/tools.js'
import { actionView, chatView, stepsOf } from '../assistant/view.js'
import { isWaiting } from '../assistant/proposal/stored.js'
import { recordAudit } from '../lib/audit.js'
import { workflowCalls } from '../lib/call-references.js'
import { workflowLibraryUses } from '../lib/library-fold.js'
import { errorForLog } from '../lib/log-error.js'
import { createLogger } from '../lib/logger.js'
import { storedDocument } from '../lib/version-save.js'
import { zValidator } from '../lib/validation.js'
import type { AppEnv } from '../types.js'
import { createAssistantProposalRoutes } from './assistant-proposals.js'

// The Assistant, in the dashboard: a person's own chats. No access key is mapped
// here, and nothing the model writes reaches a route that carries out what
// waits for a press (`/assistant/actions/:id/confirm`): the calls it makes
// come in as `apiKey.source === 'assistant'`, which session routes refuse.

const log = createLogger('assistant')

const NOT_FOUND = { error: 'Not found' }
export const OUT_OF_DATE = 'This is out of date. Ask Steppy again.'
const BUSY = 'Steppy is still answering in this chat.'
const MANY = 'Steppy is still answering in your other chats. Wait for one to finish.'
/** How often an open answer says so, for proxies that close a quiet one. */
const BEAT_MS = 15_000
const TITLE_MAX = 80
/** As many workflows to go on with as fit above the message box. */
const RECENT_SHOWN = 4

/** The project of the page it opens over: only its own. */
const recentSchema = z.object({ projectSlug: z.string().min(1).max(100).optional() })

/** What was typed after an `@` or a `#`. */
const mentionsSchema = z.object({ search: z.string().max(100).default('') })
const usableSchema = mentionsSchema.extend({
  /** The workflow the message is about: it is not offered to itself. */
  workflowId: z.string().min(1).max(64).optional(),
})

const lineNumber = z.number().int().min(1).max(1_000_000)
const codeSchema = z.object({
  path: z.string().min(1).max(500),
  name: z.string().min(1).max(255),
  lines: z.object({ from: lineNumber, to: lineNumber }).optional(),
  nodeId: z.string().min(1).max(200).optional(),
  text: z.string().max(ASSISTANT_CODE_MAX).optional(),
})

const savedNamesSchema = z.array(z.string().min(1).max(255).regex(ENV_VAR_NAME)).max(50)

const messageSchema = z
  .object({
    chatId: z.string().min(1).max(64).optional(),
    /** For a new chat: the one it takes the place of, deleted with it. */
    replaces: z.string().min(1).max(64).optional(),
    text: z.string().trim().max(ASSISTANT_MESSAGE_MAX),
    note: z
      .discriminatedUnion('kind', [
        z.object({ kind: z.literal('continue') }),
        z.object({
          kind: z.literal('saved'),
          secrets: savedNamesSchema,
          plain: savedNamesSchema,
        }),
      ])
      .optional(),
    /** What was picked for its `@` and `#` names. */
    mentions: z
      .array(
        z.object({
          kind: z.enum(['workflow', 'function', 'module', 'node', 'trigger']),
          id: z.string().min(1).max(200),
          name: z.string().min(1).max(255),
        }),
      )
      .max(ASSISTANT_MENTIONS_MAX)
      .optional(),
    code: z
      .array(codeSchema)
      .max(ASSISTANT_PIECES_MAX)
      .refine(
        (pieces) =>
          pieces.reduce((sum, { text }) => sum + (text?.length ?? 0), 0) <= ASSISTANT_CODE_MAX,
        { message: 'Select less code' },
      )
      .optional(),
    workflowId: z.string().min(1).max(64).optional(),
    /** The run of that workflow whose page is open. */
    runId: z.string().min(1).max(64).optional(),
    /** The provider picked to answer; the first connected when absent, or gone. */
    modelId: z.string().min(1).max(64).optional(),
    /** The model picked there; its first when absent, or no longer on its list. */
    model: z.string().min(1).max(200).optional(),
  })
  .refine(({ note }) => note?.kind !== 'saved' || note.secrets.length + note.plain.length > 0, {
    message: 'Name what was saved',
    path: ['note'],
  })
  .refine((body) => body.text !== '' || body.note, { message: 'Write a message', path: ['text'] })

const placeNamesSchema = z.object({
  text: z.string().trim().min(1).max(ASSISTANT_MESSAGE_MAX),
  modelId: z.string().min(1).max(64).optional(),
  model: z.string().min(1).max(200).optional(),
})

const undoSchema = z.object({ undone: z.boolean(), workflowId: z.string().min(1).max(64) })

function personOf(c: Context<AppEnv>): AssistantPerson {
  return { organizationId: c.get('organizationId'), userId: c.get('userId') }
}

function mentionScope(c: Context<AppEnv>): AssistantMentionScope {
  return {
    userId: c.get('userId'),
    projectId: c.get('projectId'),
    workspaceId: c.get('workspaceId') ?? null,
  }
}

function callerOf(c: Context<AppEnv>, projectId: string, turnId: string | null): AssistantCaller {
  const user = c.get('user')!
  return {
    ...personOf(c),
    userName: user.name ?? null,
    userEmail: user.email,
    projectId,
    turnId,
  }
}

/** Where a model comes from when the organization has none, and how its own is reached. */
function modelSources(c: Context<AppEnv>): Parameters<typeof chooseModel>[3] {
  return {
    instanceModel: () => c.get('policy').assistantModel(),
    publicFetch: c.get('publicFetch') ?? ((input, init) => fetch(input, init)),
  }
}

function titleOf(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length <= TITLE_MAX ? line : `${line.slice(0, TITLE_MAX - 1).trimEnd()}…`
}

/** Its work goes on when the page that asked is gone, where the runtime would cut it off. */
function toItsEnd<T>(c: Context<AppEnv>, work: Promise<T>): Promise<T> {
  c.get('runInBackground')(work)
  return work
}

export function createAssistantRoutes(
  runtime: AssistantRuntime,
  fetchApp: (c: Context<AppEnv>, request: Request) => Promise<Response>,
) {
  const { store, limits } = runtime
  const assistant = new Hono<AppEnv>()

  const contextFor = (c: Context<AppEnv>, caller: AssistantCaller) => {
    const inApp: FetchApp = (request) => fetchApp(c, request)
    const { organizationId, projectId } = caller
    return {
      grant: {
        id: 'assistant',
        source: 'assistant' as const,
        name: 'Assistant',
        display: 'Assistant',
        level: 'project' as const,
        permissions: {},
        projectScopes: [projectId],
        workspaceScopes: [],
        keyProjectId: null,
        expiresAt: null,
      },
      callApi: assistantCallApi(caller, { url: c.req.url, clientIp: c.get('clientIp') }, inApp),
      places: () => c.get('db').keyPlaces(organizationId, [projectId], []),
    }
  }

  assistant.get('/status', async (c) => {
    const { organizationId } = personOf(c)
    const role = c.get('orgRole')
    const canManage = role !== null && isOrgAdmin(role)
    const [{ off, models: own }, instanceModel, askName] = await Promise.all([
      store.assistantSettings.get(organizationId),
      c.get('policy').assistantModel(),
      canManage ? null : store.assistantSettings.ownerName(organizationId),
    ])
    const on = own.filter((model) => !model.off)
    const answering =
      own.length > 0 ? on : instanceModel ? [{ ...instanceModel, id: null, name: null }] : []
    const showsModel = canManage || answering.flatMap(({ models }) => models).length > 1
    const models = answering.flatMap(({ id, name: called, provider, models: names, address }) => {
      const offered = runtime.providers.find((p) => p.id === provider)
      if (!offered) return []
      const name =
        called ?? (id === null ? instanceName(offered, address) : providerName(offered, address))
      return names.map((model) => ({ id, name, model: showsModel ? model : null }))
    })
    const body: AssistantStatus = {
      off,
      models,
      providersOff: own.length > 0 && on.length === 0,
      canManage,
      askName,
    }
    return c.json(body)
  })

  // The first run's last screen. Nothing is read for someone who couldn't connect one.
  assistant.get('/first-model', async (c) => {
    const role = c.get('orgRole')
    let offer = false
    if (role !== null && isOrgAdmin(role)) {
      const [{ off, models: own }, instanceModel] = await Promise.all([
        store.assistantSettings.get(personOf(c).organizationId),
        c.get('policy').assistantModel(),
      ])
      offer = !off && own.length === 0 && !instanceModel
    }
    return c.json({ offer } satisfies AssistantFirstModel)
  })

  // The canvas asks it to know whether it has a chat to open.
  assistant.get('/workflows/:id/chat', async (c) => {
    return c.json(await store.assistantChats.latestAbout(personOf(c), c.req.param('id')))
  })

  // Read while an answer's values are still to be added.
  assistant.get('/workflows/:id/values', async (c) => {
    const values: AssistantWorkflowValues | null = await store.assistantChats.values(
      personOf(c),
      c.req.param('id'),
    )
    return values ? c.json(values) : c.json(NOT_FOUND, 404)
  })

  // What the Assistant offers to go on with, as it opens over a page.
  assistant.get('/recent', zValidator('query', recentSchema), async (c) => {
    const data: AssistantRecent[] = await store.assistantChats.recent(personOf(c), {
      project: c.req.valid('query').projectSlug,
      limit: RECENT_SHOWN,
    })
    return c.json({ data })
  })

  // Read when someone types an "@" in the message box.
  assistant.get('/mentions', zValidator('query', usableSchema), async (c) => {
    const { search, workflowId } = c.req.valid('query')
    const data: AssistantMentionOption[] = await c
      .get('db')
      .assistantMentions.search(mentionScope(c), {
        search: search.trim(),
        except: workflowId,
        limit: ASSISTANT_MENTIONS_SHOWN,
      })
    return c.json({ data })
  })

  // The same for a "#", where no editor has the nodes.
  assistant.get('/workflows/:id/nodes', zValidator('query', mentionsSchema), async (c) => {
    const data: AssistantMentionOption[] = await c
      .get('db')
      .assistantMentions.nodes(personOf(c), c.req.param('id'), {
        search: c.req.valid('query').search.trim(),
        limit: ASSISTANT_MENTIONS_SHOWN,
      })
    return c.json({ data })
  })

  assistant.get('/chats/:id', async (c) => {
    const now = new Date()
    const [person, id] = [personOf(c), c.req.param('id')]
    const [content, proposals] = await Promise.all([
      store.assistantChats.get(person, id, now.toISOString()),
      store.assistantProposals.ofChat(person, id),
    ])
    return content ? c.json(chatView(content, proposals, now.getTime())) : c.json(NOT_FOUND, 404)
  })

  // Read when someone opens what a message did.
  assistant.get('/turns/:id/steps', async (c) => {
    const rounds = await store.assistantChats.roundsOf(personOf(c), c.req.param('id'))
    return c.json({ data: stepsOf(rounds) })
  })

  assistant.post('/chats/:id/stop', async (c) => {
    await store.assistantChats.stop(personOf(c), c.req.param('id'), new Date().toISOString())
    return c.body(null, 204)
  })

  // Before the first message of someone without a project: that message makes one.
  // Never fails for want of a model: the message itself then says what is wrong.
  assistant.post('/place-names', zValidator('json', placeNamesSchema), async (c) => {
    const body = c.req.valid('json')
    const { organizationId } = personOf(c)
    let names: AssistantPlaceNames = { project: null, workspace: null }
    const chosen = await chooseModel(runtime, organizationId, body, modelSources(c))
    if ('target' in chosen) {
      try {
        names = await namePlace(runtime, chosen, body.text, c.req.raw.signal)
      } catch (error) {
        log.warn('The Assistant could not name a project', {
          provider: chosen.target.provider.id,
          ...errorForLog(error),
        })
      }
    }
    return c.json(names)
  })

  assistant.post('/messages', zValidator('json', messageSchema), async (c) => {
    const db = c.get('db')
    const person = personOf(c)
    const body = c.req.valid('json')
    const now = new Date()
    const picked = body.mentions ?? []
    const usable = picked.filter(({ kind }) => kind !== 'node' && kind !== 'trigger')
    const [chosen, before, rounds, proposals, about, run, found] = await Promise.all([
      chooseModel(runtime, person.organizationId, body, modelSources(c)),
      body.chatId ? store.assistantChats.get(person, body.chatId, now.toISOString()) : null,
      body.chatId ? store.assistantChats.rounds(person, body.chatId, limits.history) : [],
      body.chatId ? store.assistantProposals.ofChat(person, body.chatId) : [],
      body.workflowId ? db.getWorkflowForUser(person.userId, body.workflowId) : null,
      body.workflowId && body.runId ? db.getRunDetail(body.runId, body.workflowId) : null,
      usable.length > 0
        ? db.assistantMentions.find(
            mentionScope(c),
            usable.map(({ id }) => id),
          )
        : [],
    ])
    if ('problem' in chosen) {
      const { problem, providerName } = chosen
      return c.json({ error: 'The Assistant can’t answer right now', problem, providerName }, 409)
    }
    if (body.chatId && !before) return c.json(NOT_FOUND, 404)
    if (body.workflowId && about?.workflow.projectId !== c.get('projectId')) {
      return c.json(NOT_FOUND, 404)
    }

    // One that can't be used here, or not by them, stays the words they typed.
    const mentions = picked.filter(({ kind, id }) =>
      kind === 'node' || kind === 'trigger'
        ? about !== null
        : found.some((item) => item.kind === kind && item.id === id),
    )

    const turnId = nanoid()
    const chatId = body.chatId ?? nanoid()
    const workspaceId = c.get('workspaceId')
    const place: TurnPlace = {
      project: { id: c.get('projectId'), name: c.get('projectName') ?? '' },
      workspace: workspaceId ? { id: workspaceId, name: c.get('workspaceName') ?? '' } : null,
      workflow: about && {
        id: about.workflow.id,
        name: about.workflow.name,
        kind: about.workflow.kind,
      },
      // One that is gone, or another workflow's, is left out: the message goes without it.
      ...(about && run && { run: { id: run.id, status: run.status } }),
      ...(mentions.length > 0 && { mentions }),
      ...(about && body.code?.length && { code: body.code }),
      role: c.get('workspaceRole') ?? inheritedWorkspaceRole(c.get('projectRole')),
      since: before ? sinceLast(before, proposals) : [],
      note: body.note ?? null,
    }
    const begun = await store.assistantChats.begin(person, {
      id: turnId,
      chatId,
      ...(!body.chatId && {
        newChat: {
          title: titleOf(body.note ? noteText(body.note) : body.text),
          replaces: body.replaces,
        },
      }),
      text: body.text,
      place: JSON.stringify(place),
      workflowId: body.workflowId ?? null,
      now: now.toISOString(),
      deadBefore: new Date(now.getTime() - DEAD_AFTER_MS).toISOString(),
      atOnce: limits.answersAtOnce,
    })
    if (begun === 'busy') return c.json({ error: BUSY }, 409)
    if (begun === 'many') return c.json({ error: MANY }, 429)
    if (begun === 'missing') return c.json(NOT_FOUND, 404)

    // Sent never again, so not kept either: a chat holds no more than one message may bring along.
    const leftOut = rounds.filter(({ content }) => content === null)
    if (leftOut.length > 0) {
      void toItsEnd(
        c,
        store.assistantChats
          .letGo(chatId, leftOut)
          .catch((error: unknown) => log.warn('Old work was not let go', errorForLog(error))),
      )
    }

    const { target, own } = chosen
    const nativeFor = `${target.revision}:${target.model}:${runtime.setup}`
    const caller = { ...callerOf(c, c.get('projectId'), turnId), turnId }
    const saved = body.note?.kind === 'saved' ? [...body.note.secrets, ...body.note.plain] : []
    const open = [
      body.workflowId,
      before?.chat.workflowId,
      ...saved.map((name) => askedFor(before?.turns ?? [], name)),
      ...mentions.filter(({ kind }) => kind !== 'node').map(({ id }) => id),
      ...workedOn(before?.turns ?? []),
    ].filter((id) => typeof id === 'string')
    const runner = {
      db,
      runtime,
      caller,
      context: contextFor(c, caller),
      callSaved: contextFor(c, { ...caller, turnId: null }).callApi,
      workspaceId: workspaceId ?? null,
      reach: {
        home: about?.workflow.workspaceId ?? workspaceId ?? null,
        said: [...(before?.turns ?? []).map(({ text }) => text), body.text].join('\n'),
        project: c.get('projectName') ?? '',
        open: new Set(open),
        namesakes: (id: string) => store.assistantChats.namesakes(caller, id),
        places: new Map(),
      },
      wrote: new Set(wroteFiles(before?.turns ?? [])),
      tested: new Set<string>(),
      said: body.note ? '' : body.text,
      known: new Set([...open, ...askedWhich(before?.turns ?? [], body.text !== '')]),
    }
    const policy = c.get('policy')
    const standing = async (heard: boolean): Promise<AssistantTurnStanding> => {
      const [stands, off, instance] = await Promise.all([
        store.assistantChats.heard(
          turnId,
          heard ? new Date().toISOString() : null,
          own ? target.revision : null,
          c.get('session')?.id ?? null,
        ),
        policy.disabledFeatures(),
        own ? null : policy.assistantModel(),
      ])
      if (stands !== 'running') return stands
      if (off.includes('assistant')) return 'off'
      return own || instance?.revision === target.revision ? 'running' : 'no-model'
    }

    // No proxy may hold the answer back until it is whole.
    c.header('X-Accel-Buffering', 'no')
    return streamSSE(c, async (stream) => {
      const gone = new AbortController()
      stream.onAbort(() => gone.abort())
      const beat = setInterval(() => void stream.write(': beat\n\n').catch(() => {}), BEAT_MS)
      let sent: Promise<unknown> = Promise.resolve()
      const emit = <E extends keyof AssistantEvents>(event: E, data: AssistantEvents[E]) => {
        if (gone.signal.aborted) return
        sent = sent
          .then(() => stream.writeSSE({ event, data: JSON.stringify(data) }))
          .catch(() => {})
      }
      emit('begun', { chatId, turnId })
      try {
        await toItsEnd(
          c,
          runTurn({
            turnId,
            messages: [
              ...modelMessages(before?.turns ?? [], rounds, nativeFor),
              { role: 'user', text: userMessage(body.text, place) },
            ],
            nativeFor,
            using: { connection: chosen.connection, model: target.model },
            rounds: limits.rounds,
            answersMax: limits.roundAnswers,
            writesMax: limits.roundWrites,
            writesInAll: limits.turnWrites,
            callsMax: limits.roundCalls,
            store: store.assistantChats,
            standing,
            ask: (messages, signal, onText) =>
              runtime.client(
                {
                  target,
                  system: runtime.instructions,
                  tools: runtime.modelTools,
                  messages,
                  conversation: chatId,
                  signal,
                  onText,
                },
                chosen.fetch,
              ),
            runTool: (call) => runToolCall(runner, call),
            changes: async () =>
              turnChanges(
                db,
                store.assistantUndo,
                person,
                await store.assistantUndo.ofTurn(turnId),
              ),
            gone: gone.signal,
            emit,
            onError: (error) =>
              log.error('The Assistant could not finish an answer', {
                turnId,
                provider: target.provider.id,
                ...errorForLog(error),
              }),
          }),
        )
        await sent
      } finally {
        clearInterval(beat)
      }
    })
  })

  /** Why a press did nothing. */
  const notPressed = async (person: AssistantPerson, id: string): Promise<string> => {
    const [{ off }, action] = await Promise.all([
      store.assistantSettings.get(person.organizationId),
      store.assistantActions.get(person, id, new Date().toISOString()),
    ])
    if (off) return 'The Assistant was turned off'
    if (action?.status !== 'waiting' || action.stale) return OUT_OF_DATE
    if (action.kind !== 'deploy' && action.kind !== 'run') return OUT_OF_DATE
    const { proposal } = await store.assistantProposals.read(person.userId, action.targetId, null)
    return isWaiting(proposal) ? 'Keep or discard Steppy’s changes first.' : OUT_OF_DATE
  }

  // The person's press, and the only way what the model asked for is carried
  // out: claimed once in the database, then done as the person by the same
  // routes and checks as everything else.
  assistant.post('/actions/:id/confirm', async (c) => {
    const person = personOf(c)
    const id = c.req.param('id')
    const pressed = await store.assistantActions.press(person, id, new Date().toISOString())
    if (!pressed) {
      return c.json({ error: await notPressed(person, id) }, 409)
    }

    const carryOut = async () => {
      let done: { ok: boolean; stored: StoredResult }
      try {
        const name = Object.keys(WAITING_TOOLS).find((t) => WAITING_TOOLS[t] === pressed.kind)
        const tool = runtime.tools.find((t) => t.name === name)
        if (!pressed.projectId || !tool) {
          done = { ok: false, stored: { error: GONE } }
        } else {
          const caller = callerOf(c, pressed.projectId, null)
          const input = JSON.parse(pressed.input) as { id: string }
          const proposed =
            pressed.kind === 'test' &&
            isWaiting((await store.assistantProposals.read(person.userId, input.id, null)).proposal)
          const context = contextFor(c, {
            ...caller,
            ...(pressed.kind === 'install' && { installs: true }),
            ...(proposed && { proposed }),
          })
          done = pressResult(pressed.kind, await tool.run(input as never, context), proposed)
        }
      } catch (error) {
        log.error('What the Assistant asked for could not be carried out', {
          actionId: id,
          kind: pressed.kind,
          ...errorForLog(error),
        })
        done = { ok: false, stored: { error: 'It failed on the server.' } }
      }
      const status = done.ok ? 'done' : 'failed'
      await store.assistantActions.settle(id, status, JSON.stringify(done.stored))
    }
    await toItsEnd(c, carryOut())
    const now = new Date()
    const action = await store.assistantActions.get(person, id, now.toISOString())
    return action ? c.json(actionView(action, now.getTime())) : c.json(NOT_FOUND, 404)
  })

  assistant.post('/actions/:id/cancel', async (c) => {
    const now = new Date().toISOString()
    const cancelled = await store.assistantActions.cancel(personOf(c), c.req.param('id'), now)
    return cancelled ? c.body(null, 204) : c.json({ error: OUT_OF_DATE }, 409)
  })

  assistant.put('/undo/:id', zValidator('json', undoSchema), async (c) => {
    const person = personOf(c)
    const id = c.req.param('id')
    const { undone, workflowId } = c.req.valid('json')
    const [read, found] = await Promise.all([
      store.assistantUndo.read(person, id),
      workflowFor(c.get('db'), person, workflowId, 'edit'),
    ])
    if (read?.workflowId !== workflowId) return c.json(NOT_FOUND, 404)
    if ('refused' in found) return c.json({ error: found.refused }, 403)
    // Pressed twice: the first press did it.
    if ((read.state === 'undone') === undone && read.state !== 'mixed') {
      return c.json({ undone })
    }
    const by = read.changedByName
    const changed = {
      error: `${by ? (by === c.get('user')?.name ? 'You' : by) : 'Someone'} changed this workflow after your message.`,
    }
    if (!read.current || read.state === 'mixed') return c.json(changed, 409)
    if (read.held) {
      return c.json({ error: 'This workflow was deployed or locked after your message.' }, 409)
    }
    const document = read.content.version && storedDocument(read.content.version.ir)
    const swapped = await store.assistantUndo.swap(
      person,
      id,
      read,
      {
        uses: document ? workflowLibraryUses(document) : { slugs: [], nodeItemIds: [] },
        calls: document ? workflowCalls(document) : [],
      },
      nanoid(),
      new Date().toISOString(),
    )
    if (!swapped) return c.json({ error: 'This workflow just changed. Try again.' }, 409)
    const { name, projectId, workspaceId } = found.workflow
    await recordAudit(c, {
      event: undone ? 'version.undo' : 'version.redo',
      facts: { name },
      projectId,
      workspaceId,
    })
    return c.json({ undone })
  })

  assistant.route(
    '/workflows',
    createAssistantProposalRoutes(
      runtime,
      (c, projectId) => contextFor(c, callerOf(c, projectId, null)).callApi,
    ),
  )

  return assistant
}
