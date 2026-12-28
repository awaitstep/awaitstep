import { Hono, type Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import { nanoid } from 'nanoid'
import { z } from 'zod'
import {
  ASSISTANT_MESSAGE_MAX,
  ENV_VAR_NAME,
  inheritedWorkspaceRole,
  isOrgAdmin,
  type AssistantEvents,
  type AssistantStatus,
} from '@awaitstep/ir'
import type { AssistantPerson, AssistantTurnStanding } from '@awaitstep/db'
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
import { GONE, pressResult, type StoredResult } from '../assistant/press.js'
import { runToolCall } from '../assistant/run-tool.js'
import { chooseModel, providerName, type AssistantRuntime } from '../assistant/runtime.js'
import { askedFor } from '../assistant/shown.js'
import { askedWhich, workedOn } from '../assistant/which-workflow.js'
import { DEAD_AFTER_MS, runTurn } from '../assistant/turn.js'
import { WAITING_TOOLS } from '../assistant/tools.js'
import { actionView, chatView, stepsOf } from '../assistant/view.js'
import { recordAudit } from '../lib/audit.js'
import { workflowCalls } from '../lib/call-references.js'
import { workflowLibraryUses } from '../lib/library-fold.js'
import { errorForLog } from '../lib/log-error.js'
import { createLogger } from '../lib/logger.js'
import { storedDocument } from '../lib/version-save.js'
import { zValidator } from '../lib/validation.js'
import type { AppEnv } from '../types.js'

// The Assistant, in the dashboard: a person's own chats. No access key is mapped
// here, and nothing the model writes reaches a route that carries out what
// waits for a press (`/assistant/actions/:id/confirm`): the calls it makes
// come in as `apiKey.source === 'assistant'`, which session routes refuse.

const log = createLogger('assistant')

const NOT_FOUND = { error: 'Not found' }
export const OUT_OF_DATE = 'This is out of date. Ask the Assistant again.'
const BUSY = 'The Assistant is still answering in this chat.'
const MANY = 'The Assistant is still answering in your other chats. Wait for one to finish.'
/** How often an open answer says so, for proxies that close a quiet one. */
const BEAT_MS = 15_000
const TITLE_MAX = 80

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
          kind: z.literal('secret-saved'),
          name: z.string().min(1).max(255).regex(ENV_VAR_NAME),
        }),
      ])
      .optional(),
    workflowId: z.string().min(1).max(64).optional(),
    /** The provider picked to answer; the first connected when absent, or gone. */
    modelId: z.string().min(1).max(64).optional(),
    /** The model picked there; its first when absent, or no longer on its list. */
    model: z.string().min(1).max(200).optional(),
  })
  .refine((body) => body.text !== '' || body.note, { message: 'Write a message', path: ['text'] })

const undoSchema = z.object({ undone: z.boolean(), workflowId: z.string().min(1).max(64) })

function personOf(c: Context<AppEnv>): AssistantPerson {
  return { organizationId: c.get('organizationId'), userId: c.get('userId') }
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
    const answering = own.length > 0 ? on : instanceModel ? [{ ...instanceModel, id: null }] : []
    const showsModel = canManage || answering.flatMap(({ models }) => models).length > 1
    const models = answering.flatMap(({ id, provider, models: names, address }) => {
      const offered = runtime.providers.find((p) => p.id === provider)
      if (!offered) return []
      const name = providerName(offered, address)
      return names.map((model) => ({ id, provider: name, model: showsModel ? model : null }))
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

  // The canvas asks it to know whether it has a chat to open.
  assistant.get('/workflows/:id/chat', async (c) => {
    return c.json(await store.assistantChats.latestAbout(personOf(c), c.req.param('id')))
  })

  assistant.get('/chats/:id', async (c) => {
    const now = new Date()
    const content = await store.assistantChats.get(
      personOf(c),
      c.req.param('id'),
      now.toISOString(),
    )
    return content ? c.json(chatView(content, now.getTime())) : c.json(NOT_FOUND, 404)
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

  assistant.post('/messages', zValidator('json', messageSchema), async (c) => {
    const db = c.get('db')
    const person = personOf(c)
    const body = c.req.valid('json')
    const now = new Date()
    const [chosen, before, rounds, about] = await Promise.all([
      chooseModel(runtime, person.organizationId, body, {
        instanceModel: () => c.get('policy').assistantModel(),
        publicFetch: c.get('publicFetch') ?? ((input, init) => fetch(input, init)),
      }),
      body.chatId ? store.assistantChats.get(person, body.chatId, now.toISOString()) : null,
      body.chatId ? store.assistantChats.rounds(person, body.chatId, limits.history) : [],
      body.workflowId ? db.getWorkflowForUser(person.userId, body.workflowId) : null,
    ])
    if ('problem' in chosen) {
      const { problem, providerName } = chosen
      return c.json({ error: 'The Assistant can’t answer right now', problem, providerName }, 409)
    }
    if (body.chatId && !before) return c.json(NOT_FOUND, 404)
    if (body.workflowId && about?.workflow.projectId !== c.get('projectId')) {
      return c.json(NOT_FOUND, 404)
    }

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
      role: c.get('workspaceRole') ?? inheritedWorkspaceRole(c.get('projectRole')),
      since: before ? sinceLast(before) : [],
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

    const { target, own } = chosen
    const nativeFor = `${target.revision}:${target.model}:${runtime.setup}`
    const caller = { ...callerOf(c, c.get('projectId'), turnId), turnId }
    const typed = body.note?.kind === 'secret-saved' ? body.note.name : null
    const typedFor = typed && askedFor(before?.turns ?? [], typed)
    const runner = {
      db,
      runtime,
      caller,
      context: contextFor(c, caller),
      workspaceId: workspaceId ?? null,
      typed: typed && typedFor ? { name: typed, workflowId: typedFor } : null,
      said: body.note ? '' : body.text,
      known: new Set(
        [
          body.workflowId,
          before?.chat.workflowId,
          typedFor,
          ...workedOn(before?.turns ?? []),
          ...askedWhich(before?.turns ?? [], body.text !== ''),
        ].filter((id) => typeof id === 'string'),
      ),
    }
    const policy = c.get('policy')
    const standing = async (): Promise<AssistantTurnStanding> => {
      const [stands, off, instance] = await Promise.all([
        store.assistantChats.heard(turnId, new Date().toISOString(), own ? target.revision : null),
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
            rounds: limits.rounds,
            answersMax: limits.roundAnswers,
            store: store.assistantChats,
            standing,
            ask: (messages, signal, onText) =>
              runtime.client(
                {
                  target,
                  system: runtime.instructions,
                  tools: runtime.modelTools,
                  messages,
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

  // The person's press, and the only way what the model asked for is carried
  // out: claimed once in the database, then done as the person by the same
  // routes and checks as everything else.
  assistant.post('/actions/:id/confirm', async (c) => {
    const person = personOf(c)
    const id = c.req.param('id')
    const pressed = await store.assistantActions.press(person, id, new Date().toISOString())
    if (!pressed) {
      const { off } = await store.assistantSettings.get(person.organizationId)
      return c.json({ error: off ? 'The Assistant was turned off' : OUT_OF_DATE }, 409)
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
          const context = contextFor(
            c,
            pressed.kind === 'install' ? { ...caller, installs: true } : caller,
          )
          const input = JSON.parse(pressed.input) as never
          done = pressResult(pressed.kind, await tool.run(input, context))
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

  return assistant
}
