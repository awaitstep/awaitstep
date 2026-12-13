import { describe, expect, it } from 'vitest'
import type { WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import { CloudflareWorkflowsAdapter } from '../../adapter.js'
import { generateWorkflowBundle } from '../../codegen/generate.js'
import {
  RUN_FLUSH_PATH,
  RUN_TRACKER_BINDING,
  RUN_TRACKER_CLASS,
  RUN_TRACKER_MIGRATION_TAG,
} from '../../codegen/run-tracker.js'
import { generateWranglerConfig } from '../../wrangler-config.js'
import { bundleSource, providerEntrySource } from './bundle-source.js'

const step: WorkflowNode = {
  id: 'step',
  type: 'step',
  name: 'Step',
  position: { x: 0, y: 0 },
  version: '1.0.0',
  provider: 'cloudflare',
  data: { code: 'return 1;' },
}

const ir: WorkflowIR = {
  metadata: { name: 'Orders', version: 1, createdAt: '', updatedAt: '' },
  entryNodeId: 'step',
  nodes: [step],
  edges: [],
}

const trackerPaths = (paths: string[]) =>
  paths.filter((path) => path.startsWith('awaitstep/run-tracker'))

describe('a workflow that reports its own runs', () => {
  const bundle = generateWorkflowBundle(ir, { reportRuns: true })
  const entry = providerEntrySource(bundle)

  it('checks the payload of a workflow with a Trigger node inside the journaled run, so a refused one is a failed run', () => {
    const withTrigger = {
      ...ir,
      trigger: {
        inputs: [{ name: 'id', type: 'string' as const }],
        http: { method: 'POST' as const },
      },
    }
    expect(
      providerEntrySource(generateWorkflowBundle(withTrigger, { reportRuns: true })),
    ).toContain(
      'return awaitstepJournaledRun(journal, async () => workflow.run(createWorkflowContext({ env: this.env, event: { ...workflowEvent, payload: await hostStep.do("Check inputs", { retries: { limit: 0, delay: 0 } }, async () => awaitstepRunInputs(workflowEvent.payload)) }, host })));',
    )
  })

  it('journals the host and the run, and exports the tracker’s class', () => {
    expect(bundle.runTracker).toBe(true)
    expect(entry).toContain('awaitstepJournaledHost(createAwaitstepHost(hostStep, this.env, workflowEvent.instanceId), journal)') // prettier-ignore
    expect(entry).toContain('return awaitstepJournaledRun(journal, async () => workflow.run(createWorkflowContext({ env: this.env, event: workflowEvent, host })));') // prettier-ignore
    expect(entry).toContain(`awaitstepTrackerSink(this.env.${RUN_TRACKER_BINDING})`)
    expect(entry).toContain(`export const ${RUN_TRACKER_CLASS} = awaitstepRunTracker<Env>();`)
    expect(bundleSource(bundle, 'awaitstep/env.ts')).toContain(
      `${RUN_TRACKER_BINDING}: DurableObjectNamespace;`,
    )
  })

  it('puts the flush route and the start notice around whatever handlers the entry has', () => {
    expect(entry).toMatch(/export default awaitstepTrackedHandlers\(\{\n {2}async fetch\(/)
    expect(entry).toContain('}, "workflow");')
    expect(entry).not.toContain('export default {')

    const ownFetch = generateWorkflowBundle(
      {
        ...ir,
        runtime: {
          files: [
            {
              path: 'handlers/fetch.ts',
              source: 'export default async () => new Response("mine")',
            },
          ],
        },
      },
      { reportRuns: true },
    )
    expect(providerEntrySource(ownFetch)).toContain('export default awaitstepTrackedHandlers({')
  })

  it('carries the tracker’s rules and its Cloudflare half, under the names its config binds', () => {
    const paths = trackerPaths(bundle.files.map((file) => file.path))
    expect(paths).toEqual(
      expect.arrayContaining([
        'awaitstep/run-tracker/index.ts',
        'awaitstep/run-tracker/journal.ts',
        'awaitstep/run-tracker/signing.ts',
        'awaitstep/run-tracker-cloudflare/run-tracker-object.ts',
        'awaitstep/run-tracker-cloudflare/platform-reader.ts',
      ]),
    )
    // No test file or fixture of the SDK's travels with a deploy.
    expect(paths.filter((path) => /test|fixture/.test(path))).toEqual([])
    const object = bundleSource(bundle, 'awaitstep/run-tracker-cloudflare/run-tracker-object.ts')
    expect(object).toContain(`class ${RUN_TRACKER_CLASS} extends DurableObject`)
    expect(object).toContain(`${RUN_TRACKER_BINDING}?: DurableObjectNamespace`)
    // The app's flush call and the Worker's route name the same path.
    expect(object).toContain(`FLUSH_PATH = '${RUN_FLUSH_PATH}'`)
    // Signed, never the token itself: nothing sends it as a bearer.
    for (const file of bundle.files) expect(file.source).not.toMatch(/authorization|Bearer/i)
  })

  it('is as it was with no tracker asked for', () => {
    const plain = generateWorkflowBundle(ir)
    expect(plain.runTracker).toBeUndefined()
    expect(trackerPaths(plain.files.map((file) => file.path))).toEqual([])
    const source = providerEntrySource(plain)
    expect(source).not.toMatch(/awaitstepTrackedHandlers|awaitstepJournaled|AwaitstepRunTracker/)
    expect(source).toContain('return workflow.run(flow);')
    expect(source).toContain('export default {')
    expect(bundleSource(plain, 'awaitstep/env.ts')).not.toContain(RUN_TRACKER_BINDING)
  })

  // A Worker keeps the class once it has it: Cloudflare refuses a deploy that leaves out a class an earlier
  // one created. So a workflow that reports nowhere still exports and binds it, and journals nothing.
  it('carries the class alone when its runs report nowhere', () => {
    const idle = generateWorkflowBundle(ir, { runTracker: true })
    expect(idle.runTracker).toBe(true)
    expect(trackerPaths(idle.files.map((file) => file.path))).toEqual(
      trackerPaths(bundle.files.map((file) => file.path)),
    )
    const source = providerEntrySource(idle)
    expect(source).toContain(`export const ${RUN_TRACKER_CLASS} = awaitstepRunTracker<Env>();`)
    expect(source).not.toMatch(/awaitstepTrackedHandlers|awaitstepJournaled|awaitstepTrackerSink/)
    expect(source).toContain('return workflow.run(flow);')
    expect(source).toContain('export default {')
    expect(bundleSource(idle, 'awaitstep/env.ts')).toContain(RUN_TRACKER_BINDING)
  })

  it('is carried by every workflow the provider generates to deploy, and by no function', () => {
    const provider = new CloudflareWorkflowsAdapter()
    expect(provider.generate(ir, { provider: 'cloudflare', credentials: {} }).runTracker).toBe(true)
    const fn = { ...ir, kind: 'script' as const }
    expect(
      provider.generate(fn, { provider: 'cloudflare', credentials: {} }).runTracker,
    ).toBeUndefined()
  })
})

// Where one Worker runs many workflows' code (a managed runtime), that Worker keeps each run's journal and
// hosts its tracker: the code it is handed carries neither, and nothing to report with.
describe('a workflow whose host Worker tracks its runs', () => {
  const inline: WorkflowNode = {
    ...step,
    id: 'tidy',
    name: 'Tidy',
    data: { code: 'const tidied = 1;', inline: true },
  }
  const withInline: WorkflowIR = {
    ...ir,
    nodes: [step, inline],
    edges: [{ id: 'e1', source: 'step', target: 'tidy' }],
  }
  const reporting = {
    provider: 'cloudflare',
    credentials: {},
    // Even a deploy that was given somewhere to report.
    envVars: { AWAITSTEP_REPORT_TOKEN: { value: 'token', isSecret: true } },
  }
  const hosted = new CloudflareWorkflowsAdapter({ hostTracksRuns: true }).generate(
    withInline,
    reporting,
  )
  const entry = providerEntrySource(hosted)

  it('carries no tracker, no journal and no route of its own, whatever its deploy was given', () => {
    expect(hosted.runTracker).toBeUndefined()
    expect(trackerPaths(hosted.files.map((file) => file.path))).toEqual([])
    expect(entry).not.toMatch(/awaitstepTrackedHandlers|awaitstepJournaled|awaitstepTrackerSink/)
    expect(entry).not.toContain(RUN_TRACKER_CLASS)
    expect(entry).not.toContain(RUN_FLUSH_PATH)
    expect(entry).toContain('return workflow.run(flow);')
    expect(bundleSource(hosted, 'awaitstep/env.ts')).not.toContain(RUN_TRACKER_BINDING)
  })

  it('says an inline node’s and a block’s marks to the step object its host handed it, in a call that cannot fail the run', () => {
    expect(entry).toContain('mark(name: string, what: "start" | "end" | "failed", error?: unknown): void {') // prettier-ignore
    expect(entry).toMatch(/\.mark\?\.\(name, what, said\);\n\s+Promise\.resolve\(told\)\.catch\(\(\) => \{\}\);\n\s+\} catch \{/) // prettier-ignore
    // A runner without a block's call yet is not called: nothing of it can fail the run.
    expect(entry).toMatch(/\.markBlock\?\.\(name, what, said\);\n\s+Promise\.resolve\(told\)\.catch\(\(\) => \{\}\);\n\s+\} catch \{/) // prettier-ignore
    // Only an error's name and message cross to the host, never the thrown value itself.
    expect(entry).toContain('said = {')
  })

  it('has no such call where the code keeps its own journal, or keeps none', () => {
    const own = new CloudflareWorkflowsAdapter().generate(withInline, reporting)
    expect(own.runTracker).toBe(true)
    expect(providerEntrySource(own)).not.toContain('.mark(name, what, said)')
    const idle = new CloudflareWorkflowsAdapter().generate(withInline, {
      provider: 'cloudflare',
      credentials: {},
    })
    expect(providerEntrySource(idle)).not.toContain('.mark(name, what, said)')
  })
})

describe('the config of a Worker that carries the tracker', () => {
  const base = {
    workerName: 'awaitstep-orders',
    className: 'Orders',
    workflowName: 'orders',
    main: './worker.ts',
  }

  it('binds the class and creates it with a migration that never changes', () => {
    const config = JSON.parse(generateWranglerConfig({ ...base, runTracker: true }))
    expect(config.durable_objects).toEqual({
      bindings: [{ name: RUN_TRACKER_BINDING, class_name: RUN_TRACKER_CLASS }],
    })
    expect(config.migrations).toEqual([
      { tag: RUN_TRACKER_MIGRATION_TAG, new_sqlite_classes: [RUN_TRACKER_CLASS] },
    ])
    expect([RUN_TRACKER_BINDING, RUN_TRACKER_CLASS, RUN_TRACKER_MIGRATION_TAG]).toEqual([
      'AWAITSTEP_RUN_TRACKER',
      'AwaitstepRunTracker',
      'awaitstep-v1',
    ])
  })

  it.each([
    ['a workflow whose bundle has no tracker', { ...base }],
    ['a function', { kind: 'script' as const, workerName: 'fn', main: './worker.ts', runTracker: true }], // prettier-ignore
  ])('has neither for %s', (_name, given) => {
    const config = JSON.parse(generateWranglerConfig(given))
    expect(config.durable_objects).toBeUndefined()
    expect(config.migrations).toBeUndefined()
  })

  it('does not let a workflow’s own overrides replace them', () => {
    const config = JSON.parse(
      generateWranglerConfig({
        ...base,
        runTracker: true,
        overrides: { durable_objects: { bindings: [] }, migrations: [] },
      }),
    )
    expect(config.durable_objects.bindings).toHaveLength(1)
    expect(config.migrations).toHaveLength(1)
  })
})
