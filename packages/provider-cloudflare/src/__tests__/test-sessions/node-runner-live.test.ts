import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { WorkflowIR } from '@awaitstep/ir'
import type { StartedTestSessionHandle, TestInstanceSteps } from '@awaitstep/codegen'
import { CloudflareWorkflowsAdapter } from '../../adapter.js'
import { leftoverGroups } from '../../leftover-groups.js'
import { NodeTestSessionRunner } from '../../test-sessions/node-runner.js'

/** Real wrangler dev: what a self-hosted test session runs. */

const SECRET = 'hunter2-very-secret'

const ir: WorkflowIR = {
  metadata: {
    name: 'traced',
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  nodes: [
    {
      id: 'fetch',
      type: 'step',
      name: 'Fetch',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: { code: 'return { ok: true };' },
    },
    {
      id: 'tidy',
      type: 'step',
      name: 'Tidy',
      position: { x: 0, y: 50 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: { code: 'const tidied = 1;', inline: true },
    },
    {
      id: 'nap',
      type: 'sleep',
      name: 'Nap',
      position: { x: 0, y: 100 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: { duration: '3 seconds' },
    },
    {
      id: 'approve',
      type: 'wait_for_event',
      name: 'Approve',
      position: { x: 0, y: 200 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: { eventType: 'approve', timeout: '10 minutes' },
    },
  ],
  edges: [
    { id: 'e1', source: 'fetch', target: 'tidy' },
    { id: 'e0', source: 'tidy', target: 'nap' },
    { id: 'e2', source: 'nap', target: 'approve' },
  ],
  entryNodeId: 'fetch',
}

const runner = new NodeTestSessionRunner({ portRange: { from: 8870, to: 8899 } })
let handle: StartedTestSessionHandle

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 30_000
  for (;;) {
    const value = await read()
    if (done(value) || Date.now() > deadline) return value
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
}

const statusOf = (steps: TestInstanceSteps | null) =>
  (steps?.steps ?? []).map((step) => `${step.kind}:${step.status}`)

describe.skipIf(process.platform === 'win32')('a self-hosted test session, live', () => {
  beforeAll(async () => {
    const adapter = new CloudflareWorkflowsAdapter()
    // As the API generates for a test session: the workflow journals its run, and the entry prints it.
    const bundle = adapter.generate(ir, {
      provider: 'cloudflare',
      credentials: {},
      options: { testSession: true },
    })
    const target = {
      sessionId: 'live-steps-1',
      workflowId: 'traced',
      workflowName: 'traced',
      ir,
      secrets: { API_TOKEN: SECRET },
    }
    const started = await runner.start(bundle, target)
    handle = {
      sessionId: target.sessionId,
      containerId: runner.containerId(target.sessionId),
      ...started,
    }
  }, 120_000)

  afterAll(async () => {
    if (handle) await runner.stop(handle)
  })

  it('runs under a command line a later API can find it by', async () => {
    const { stdout } = await promisify(execFile)('ps', [
      '-ww',
      '-o',
      'pid=,pgid=,command=',
      '-p',
      handle.processId,
    ])
    const [, pid, group, command] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(stdout.trim())!
    // As listed once the API that started it is gone.
    expect(leftoverGroups(`${pid} 1 ${group} ${command}`)).toEqual([
      { group: Number(handle.processId), workspace: handle.containerId },
    ])
  })

  it('reports each step as it goes, keeps step lines out of Output, and ends one instance', async () => {
    const triggered = await runner.trigger(handle, {})
    const instanceId = (triggered.body as { instanceId: string }).instanceId
    expect(instanceId).toBeTruthy()

    const napping = await until(
      () => runner.instanceSteps(handle, instanceId),
      (steps) => statusOf(steps).includes('sleep:waiting'),
    )
    // The inline node between them is listed too, as a deployed run lists it.
    expect(statusOf(napping)).toEqual(['do:complete', 'inline:complete', 'sleep:waiting'])

    const waiting = await until(
      () => runner.instanceSteps(handle, instanceId),
      (steps) => statusOf(steps).includes('waitForEvent:waiting'),
    )
    expect(statusOf(waiting)).toEqual([
      'do:complete',
      'inline:complete',
      'sleep:complete',
      'waitForEvent:waiting',
    ])
    const fetched = waiting!.steps[0]!
    expect(fetched.attemptCount).toBe(1)
    // Nothing reads its return, yet it is kept, so the run shows what the step gave.
    expect(fetched.output).toEqual({ ok: true })

    const sent = await runner.sendEvent(handle, instanceId, 'approve', {
      by: 'ada',
      token: SECRET,
      big: 'x'.repeat(9000),
    })
    expect(sent.status).toBeLessThan(300)
    const approved = await until(
      () => runner.instanceSteps(handle, instanceId),
      (steps) => statusOf(steps).includes('waitForEvent:complete'),
    )
    const event = approved!.steps[3]!
    // What it took, without the session's secret, cut to what a step keeps.
    expect(event.outputTruncated).toBe(true)
    expect(event.output).toContain('"by":"ada"')
    expect(event.output).toContain('[secret]')
    expect(JSON.stringify(approved)).not.toContain(SECRET)

    // The marker is random: the session id the code could learn gives none.
    const entry = await readFile(join(handle.containerId, 'awaitstep-test-entry.js'), 'utf-8')
    expect(entry).toContain('awaitstep-step:')
    expect(entry).not.toContain(`awaitstep-step:${handle.sessionId}`)

    const log = await readFile(join(handle.containerId, 'output.log'), 'utf-8')
    expect(log).not.toContain('awaitstep-step')
    const page = await runner.logs(handle)
    expect(page.entries.some((entry) => entry.text.includes('awaitstep-step'))).toBe(false)

    const second = await runner.trigger(handle, {})
    const secondId = (second.body as { instanceId: string }).instanceId
    await until(
      () => runner.instanceSteps(handle, secondId),
      (steps) => statusOf(steps).includes('waitForEvent:waiting'),
    )
    const ended = await runner.terminate(handle, secondId)
    expect(ended.status).toBe(200)
    const status = await until(
      () => runner.instanceStatus(handle, secondId),
      (answer) => (answer.body as { status?: string })?.status === 'terminated',
    )
    expect((status.body as { status: string }).status).toBe('terminated')
    expect((await runner.terminate(handle, 'no-such-instance')).status).toBe(404)
  }, 120_000)

  it('a stop while it is starting ends the worker, and the start says it was stopped', async () => {
    const groups: number[] = []
    let spawned = () => {}
    const isSpawned = new Promise<void>((resolve) => (spawned = resolve))
    const stopping = new NodeTestSessionRunner({
      portRange: { from: 8840, to: 8869 },
      processGroups: { started: (pid) => (groups.push(pid), spawned()), stopped: () => {} },
    })
    const bundle = new CloudflareWorkflowsAdapter().generate(ir, {
      provider: 'cloudflare',
      credentials: {},
      options: { testSession: true },
    })
    const sessionId = 'live-stop-1'
    const start = stopping
      .start(bundle, { sessionId, workflowId: 'traced', workflowName: 'traced', ir })
      .then(
        () => null,
        (err: unknown) => err,
      )
    await isSpawned
    // As the API holds a session still starting: no process id, no port.
    await stopping.stop({ sessionId, containerId: stopping.containerId(sessionId) })

    expect(await start).toMatchObject({
      status: 409,
      message: 'Test session was stopped while starting',
    })
    expect(() => process.kill(-groups[0]!, 0)).toThrow()
    await expect(access(stopping.containerId(sessionId))).rejects.toThrow()
  }, 60_000)

  it('a start that fails by itself says why, not that it was stopped', async () => {
    const failing = new NodeTestSessionRunner({
      portRange: { from: 8810, to: 8839 },
      readyTimeoutMs: 1,
    })
    const bundle = new CloudflareWorkflowsAdapter().generate(ir, {
      provider: 'cloudflare',
      credentials: {},
      options: { testSession: true },
    })
    await expect(
      failing.start(bundle, {
        sessionId: 'live-fail-1',
        workflowId: 'traced',
        workflowName: 'traced',
        ir,
      }),
    ).rejects.toThrow('did not become ready')
  }, 60_000)
})
