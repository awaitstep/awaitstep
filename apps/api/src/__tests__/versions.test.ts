import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  contentHash,
  handlerModuleScaffold,
  triggerFetchScaffold,
  triggerScheduledScaffold,
} from '@awaitstep/codegen'
import {
  createTestApp,
  recordedAuditEvents,
  resetStore,
  TEST_USER_ID,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  mockDb,
  patchStoredVersion,
  storedVersion,
} from './helpers.js'
import { graphHash } from '../lib/graph-hash.js'
import { persistVersion, readForSave } from '../lib/version-save.js'
import { toWorkflowFileRows } from '../lib/project-files.js'
import { useExtensionProviders } from '../lib/provider-registry.js'

const validIR = {
  metadata: {
    name: 'test',
    version: 1,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  nodes: [
    {
      id: 'step-1',
      type: 'step',
      name: 'Hello',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: { code: 'return 1;' },
    },
  ],
  edges: [],
  entryNodeId: 'step-1',
}

const modifiedIR = {
  ...validIR,
  nodes: [
    {
      id: 'step-1',
      type: 'step',
      name: 'Modified',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: { code: 'return 2;' },
    },
  ],
}

/** `modifiedIR`'s step as a save stores it: the body wrapped into its module. */
const MODIFIED_MODULE =
  'export default async function modified({ env, event, inputs, ctx }) {\n  return 2;\n}\n'

/** A fresh first save seeds the HTTP entry; these tests are about the other files. */
function withoutSeededEntry<T extends { path: string }>(files: readonly T[] | undefined): T[] {
  return (files ?? []).filter((f) => f.path !== 'handlers/fetch.ts')
}

/**
 * Runs `meanwhile` between a save's read and its write, once: another writer
 * getting there first. With `lost` the write is then lost outright, as one
 * whose check no longer holds.
 */
function beforeNextWrite(
  meanwhile: (latest: { id: string; ir: string }) => Promise<void>,
  options: { lost?: boolean } = {},
) {
  const real = mockDb.saveVersion
  return vi.spyOn(mockDb, 'saveVersion').mockImplementationOnce(async (save) => {
    if (save.write.as !== 'new') await meanwhile(save.write.latest)
    return options.lost ? { version: null, filesWritten: 0 } : real.call(mockDb, save)
  })
}

function url(path: string) {
  return `${path}${path.includes('?') ? '&' : '?'}projectId=${TEST_PROJECT_ID}`
}

describe('version routes', () => {
  let app: ReturnType<typeof createTestApp>

  beforeEach(async () => {
    resetStore()
    app = createTestApp()
    await mockDb.createWorkflow({
      id: 'wf-1',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Test',
    })
  })

  describe('POST /api/workflows/:workflowId/versions', () => {
    describe('a ${…} typed in a text field', () => {
      const withUrl = (irVersion: number, typed: string) => ({
        ...validIR,
        irVersion,
        nodes: [
          {
            ...validIR.nodes[0]!,
            type: 'http_request',
            data: { method: 'GET', url: typed },
          },
        ],
      })
      const save = async (ir: object) => {
        const res = await app.request(url('/api/workflows/wf-1/versions'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ir }),
        })
        const body = (await res.json()) as { id: string; ir: string; warnings?: unknown[] }
        return { ...body, url: JSON.parse(body.ir).nodes[0].data.url as string }
      }

      it('is saved as text, and the save says it is sent as typed', async () => {
        const saved = await save(withUrl(4, 'https://x/${env.HOST}'))
        expect(saved.url).toBe('https://x/${env.HOST}')
        expect(saved.warnings).toEqual([
          {
            nodeId: 'step-1',
            nodeName: 'Hello',
            message:
              '“${env.HOST}” in “url” is sent as typed. To insert a value, write {{env.HOST}}.',
          },
        ])
      })

      it('from an older document becomes an expression, and saving that again changes nothing', async () => {
        const saved = await save(withUrl(4, 'https://x/{{env.HOST}}'))
        const old = JSON.parse(saved.ir.replace('{{env.HOST}}', '${env.HOST}'))
        old.irVersion = 3
        patchStoredVersion(saved.id, { ir: JSON.stringify(old) })
        const again = await save(old)
        expect(again.id).toBe(saved.id)
        expect(again).not.toHaveProperty('warnings')
        // Nothing was written: the stored row is still the older document.
        expect(JSON.parse(storedVersion(saved.id)!.ir).irVersion).toBe(3)
      })
    })

    it('creates a version with IR only', async () => {
      const res = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir: validIR }),
      })
      expect(res.status).toBe(201)
      const body = await res.json()
      expect(body.version).toBe(1)
      expect(body.workflowId).toBe('wf-1')
      expect(body.ir).toBeDefined()
    })

    describe('the kind is the item’s', () => {
      it.each([
        { item: 'workflow', document: 'script' },
        { item: 'script', document: 'workflow' },
      ] as const)(
        'refuses a $document document on a $item and stores nothing',
        async ({ item, document }) => {
          await mockDb.createWorkflow({
            id: 'wf-kind',
            projectId: TEST_PROJECT_ID,
            createdBy: TEST_USER_ID,
            name: 'Kind',
            kind: item,
          })
          const res = await app.request(url('/api/workflows/wf-kind/versions'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ir: { ...validIR, ...(document && { kind: document }) } }),
          })
          expect(res.status).toBe(400)
          const body = await res.json()
          expect(body.details).toEqual([
            { path: 'kind', message: expect.stringContaining('can’t become a function') },
          ])
          expect((await mockDb.listVersionsByWorkflow('wf-kind')).data).toHaveLength(0)
        },
      )

      it('refuses to revert to a version of the other kind', async () => {
        await mockDb.createWorkflow({
          id: 'wf-old',
          projectId: TEST_PROJECT_ID,
          createdBy: TEST_USER_ID,
          name: 'Old',
          kind: 'script',
        })
        // Stored before kinds were locked: a workflow's document on a function.
        const old = await mockDb.createVersion({
          id: 'v-old',
          workflowId: 'wf-old',
          ir: JSON.stringify({ ...validIR, kind: 'workflow' }),
        })
        const res = await app.request(url(`/api/workflows/wf-old/versions/${old.id}/revert`), {
          method: 'POST',
        })
        expect(res.status).toBe(400)
        expect((await res.json()).details).toEqual([
          { path: 'kind', message: expect.stringContaining('can’t become a function') },
        ])
        expect((await mockDb.listVersionsByWorkflow('wf-old')).data).toHaveLength(1)
      })

      it.each([
        { label: 'names its kind', kind: 'script' },
        { label: 'has no kind (saved before the field existed)', kind: undefined },
      ] as const)('saves a function’s document that $label, as a function', async ({ kind }) => {
        await mockDb.createWorkflow({
          id: 'wf-fn',
          projectId: TEST_PROJECT_ID,
          createdBy: TEST_USER_ID,
          name: 'Fn',
          kind: 'script',
        })
        const res = await app.request(url('/api/workflows/wf-fn/versions'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ir: { ...validIR, ...(kind && { kind }) } }),
        })
        expect(res.status).toBe(201)
        const { id } = await res.json()
        const stored = await mockDb.getVersionForRevert('wf-fn', id)
        expect(JSON.parse(stored!.version.ir).kind).toBe('script')
      })

      it('reverts a function to a version saved without a kind', async () => {
        await mockDb.createWorkflow({
          id: 'wf-fn-old',
          projectId: TEST_PROJECT_ID,
          createdBy: TEST_USER_ID,
          name: 'Fn',
          kind: 'script',
        })
        const old = await mockDb.createVersion({
          id: 'v-fn-old',
          workflowId: 'wf-fn-old',
          ir: JSON.stringify(validIR),
        })
        const res = await app.request(url(`/api/workflows/wf-fn-old/versions/${old.id}/revert`), {
          method: 'POST',
        })
        expect(res.status).toBe(201)
      })
    })

    describe('a call out of reach', () => {
      const calling = (target: string) => ({
        ...validIR,
        nodes: [
          {
            ...validIR.nodes[0],
            id: 'call',
            type: 'sub_workflow',
            name: 'Call it',
            // A workflow id is picked on AwaitStep; anything else is a Worker typed on the Cloudflare side.
            data: target.startsWith('wf-')
              ? { target: 'awaitstep', workflowId: target, waitForCompletion: false }
              : {
                  target: 'cloudflare',
                  params: {
                    cf: { scriptName: target, workflowName: 'other', className: 'OtherWorkflow' },
                  },
                  waitForCompletion: false,
                },
          },
        ],
        entryNodeId: 'call',
      })
      const save = (target: string) =>
        app.request(url('/api/workflows/wf-1/versions'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ir: calling(target) }),
        })

      beforeEach(async () => {
        for (const id of ['wf-near', 'wf-far']) {
          await mockDb.createWorkflow({
            id,
            projectId: TEST_PROJECT_ID,
            createdBy: TEST_USER_ID,
            name: id,
          })
        }
        const far = (await mockDb.getWorkflowById('wf-far'))!
        // Another workspace of the same project.
        await mockDb.updateWorkflow('wf-far', { ...far, workspaceId: 'ws-other' } as never)
        // Both are live on an account every project may use.
        await mockDb.createConnection({
          id: 'conn-live',
          organizationId: TEST_ORG_ID,
          createdBy: TEST_USER_ID,
          provider: 'cloudflare',
          credentials: '{}',
          name: 'Acme production',
          allProjects: true,
        })
        for (const id of ['wf-near', 'wf-far']) {
          await mockDb.createDeployment({
            id: `d-${id}`,
            workflowId: id,
            versionId: `v-${id}`,
            versionNumber: 1,
            connectionId: 'conn-live',
            serviceName: `awaitstep-${id}`,
            status: 'success',
          })
        }
      })

      it('warns when what it picks is not deployed where it is, or anywhere yet', async () => {
        // The caller is live on Acme production; Near is not, once its deploy is gone.
        await mockDb.createDeployment({
          id: 'd-caller',
          workflowId: 'wf-1',
          versionId: 'v-caller',
          versionNumber: 1,
          connectionId: 'conn-live',
          serviceName: 'awaitstep-wf-1',
          status: 'success',
        })
        expect(await (await save('wf-near')).json()).not.toHaveProperty('warnings')
        await mockDb.createConnection({
          id: 'conn-staging',
          organizationId: TEST_ORG_ID,
          createdBy: TEST_USER_ID,
          provider: 'cloudflare',
          credentials: '{}',
          name: 'Staging',
          allProjects: true,
        })
        await mockDb.createDeployment({
          id: 'd-caller-staging',
          workflowId: 'wf-1',
          versionId: 'v-caller',
          versionNumber: 1,
          connectionId: 'conn-staging',
          serviceName: 'awaitstep-wf-1',
          status: 'success',
        })
        const warned = await save('wf-near')
        expect(warned.status).toBe(200)
        expect((await warned.json()).warnings).toEqual([
          {
            nodeId: 'call',
            nodeName: 'Call it',
            message: 'wf-near isn’t deployed to Staging. Deploy it there first.',
          },
        ])

        await mockDb.createWorkflow({
          id: 'wf-new',
          projectId: TEST_PROJECT_ID,
          createdBy: TEST_USER_ID,
          name: 'New one',
        })
        expect((await (await save('wf-new')).json()).warnings).toEqual([
          {
            nodeId: 'call',
            nodeName: 'Call it',
            message: 'New one isn’t deployed yet. Deploy it before this one.',
          },
        ])
      })

      it('warns when Call Workflow picks a function', async () => {
        await mockDb.createWorkflow({
          id: 'wf-crm',
          projectId: TEST_PROJECT_ID,
          createdBy: TEST_USER_ID,
          name: 'CRM push',
          kind: 'script',
        })
        const warned = await save('wf-crm')
        expect(warned.status).toBe(201)
        expect((await warned.json()).warnings).toEqual([
          {
            nodeId: 'call',
            nodeName: 'Call it',
            message: 'CRM push is a function, not a workflow. Call it with Call Function.',
          },
        ])
      })

      it('saves and warns, naming the node, until the target is shared', async () => {
        const warned = await save('wf-far')
        expect(warned.status).toBe(201)
        expect((await warned.json()).warnings).toEqual([
          {
            nodeId: 'call',
            nodeName: 'Call it',
            message:
              'This calls "wf-far", which it can’t reach. A workflow or function can call what is in its own workspace, and what another workspace of its project has shared.',
          },
        ])
        // Saved again unchanged: still said.
        expect((await (await save('wf-far')).json()).warnings).toHaveLength(1)

        const far = (await mockDb.getWorkflowById('wf-far'))!
        await mockDb.updateWorkflow('wf-far', { ...far, sharedAt: '2026-01-01' } as never)
        expect(await (await save('wf-far')).json()).not.toHaveProperty('warnings')
      })

      it('lets a name it does not know through, and warns of it where calls are strict', async () => {
        expect(await (await save('some-other-worker')).json()).not.toHaveProperty('warnings')
        useExtensionProviders([{ id: 'strict', strictCallTargets: true }])
        try {
          const warned = await save('some-other-worker')
          expect(warned.status).toBe(200)
          expect((await warned.json()).warnings).toMatchObject([{ nodeId: 'call' }])
          expect(await (await save('wf-near')).json()).not.toHaveProperty('warnings')
          // A project with an account it alone uses may call what it deployed there.
          await mockDb.createConnection({
            id: 'conn-own',
            organizationId: TEST_ORG_ID,
            createdBy: TEST_USER_ID,
            provider: 'cloudflare',
            credentials: '{}',
            name: 'Own',
            allProjects: false,
          })
          expect(await (await save('some-other-worker')).json()).not.toHaveProperty('warnings')
        } finally {
          useExtensionProviders([])
        }
      })

      it('warns of it when a revert brings the call back', async () => {
        const first = await (await save('wf-far')).json()
        // Deployed, so the next save is a new version rather than an overwrite.
        await mockDb.createDeployment({
          id: 'd-1',
          workflowId: 'wf-1',
          versionId: first.id,
          connectionId: 'conn-1',
          serviceName: 'svc',
          status: 'success',
        } as never)
        await save('wf-near')
        const reverted = await app.request(url(`/api/workflows/wf-1/versions/${first.id}/revert`), {
          method: 'POST',
        })
        expect(reverted.status).toBe(201)
        expect((await reverted.json()).warnings).toMatchObject([{ nodeId: 'call' }])
      })
    })

    it('seeds handlers/fetch.ts on the first save, written against the AwaitStep handler contract', async () => {
      const res = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir: validIR }),
      })
      expect(res.status).toBe(201)
      const project = await app.request(url('/api/workflows/wf-1/project'))
      expect(project.status).toBe(200)
      const body = (await project.json()) as { files: { path: string }[] }
      expect(body.files.map((f) => f.path)).toEqual(['handlers/fetch.ts'])
      const file = await app.request(url('/api/workflows/wf-1/files/handlers/fetch.ts'))
      const source = ((await file.json()) as { source: string }).source
      expect(source).toContain(
        'import { startWorkflow, workflowStatus } from "#awaitstep/workflow";',
      )
      expect(source).toContain('import type { FetchContext } from "#awaitstep/runtime";')
      expect(source).toContain('({ request, env }: FetchContext<Env>)')
      expect(source).not.toContain('#app/worker')
      expect(source).not.toContain('ExecutionContext')
    })

    describe('entry files with a Trigger node', () => {
      const post = (ir: unknown, baseGraphHash?: string) =>
        app.request(url('/api/workflows/wf-1/versions'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ir, ...(baseGraphHash && { baseGraphHash }) }),
        })
      const files = async () =>
        Object.fromEntries(
          (await mockDb.listWorkflowFiles('wf-1')).map((file) => [file.path, file.source]),
        )
      const http = { inputs: [], http: { method: 'POST' } }
      const scheduled = { ...http, schedules: ['0 9 * * *'] }

      it('writes handlers/fetch.ts and, with schedules, handlers/scheduled.ts calling the node', async () => {
        expect((await post({ ...validIR, trigger: scheduled })).status).toBe(201)
        expect(await files()).toEqual({
          'handlers/fetch.ts': triggerFetchScaffold(),
          'handlers/scheduled.ts': triggerScheduledScaffold(),
        })
      })

      it('swaps the stock files as the schedules and the node go, keeping a changed one', async () => {
        const first = await post({ ...validIR, trigger: scheduled })
        let { graphHash: base } = (await first.json()) as { graphHash: string }
        const next = async (ir: unknown) => {
          const res = await post(ir, base)
          expect(res.ok).toBe(true)
          base = ((await res.json()) as { graphHash: string }).graphHash
        }

        await next({ ...validIR, trigger: http })
        expect(Object.keys(await files())).toEqual(['handlers/fetch.ts'])

        await next(validIR)
        expect(await files()).toEqual({
          'handlers/fetch.ts': handlerModuleScaffold({ kind: 'fetch', target: 'workflow' }),
        })

        await mockDb.upsertWorkflowFile({
          id: 'f-mine',
          workflowId: 'wf-1',
          path: 'handlers/fetch.ts',
          source: '// mine',
          hash: contentHash('// mine'),
          size: 7,
        })
        await next({ ...validIR, trigger: http })
        expect(await files()).toEqual({ 'handlers/fetch.ts': '// mine' })
      })

      it('swaps an untouched default fetch.ts when a Trigger node is added', async () => {
        const first = await post(validIR)
        const { graphHash: base } = (await first.json()) as { graphHash: string }
        expect(await files()).toEqual({
          'handlers/fetch.ts': handlerModuleScaffold({ kind: 'fetch', target: 'workflow' }),
        })
        expect((await post({ ...validIR, trigger: http }, base)).ok).toBe(true)
        expect(await files()).toEqual({ 'handlers/fetch.ts': triggerFetchScaffold() })
      })

      describe('near the file limit', () => {
        const addFiles = (count: number) =>
          mockDb.upsertWorkflowFiles(
            toWorkflowFileRows(
              'wf-1',
              Array.from({ length: count }, (_, i) => ({ path: `lib/f${i}.ts`, source: '//' })),
            ),
          )

        it('saves when the entry files it adds and removes leave the count at the limit', async () => {
          const first = await post({ ...validIR, trigger: scheduled })
          const { graphHash: base } = (await first.json()) as { graphHash: string }
          await mockDb.deleteWorkflowFile({ workflowId: 'wf-1', path: 'handlers/fetch.ts' })
          await addFiles(99)
          expect((await post({ ...validIR, trigger: http }, base)).ok).toBe(true)
          const paths = Object.keys(await files())
          expect(paths).toHaveLength(100)
          expect(paths).toContain('handlers/fetch.ts')
        })

        it('refuses to add a file to a project already over it', async () => {
          await addFiles(101)
          const res = await post({ ...validIR, trigger: http })
          expect(res.status).toBe(422)
          expect(await res.json()).toMatchObject({
            error: 'Invalid project files',
            details: [{ message: 'Maximum 100 project files' }],
          })
          expect(Object.keys(await files())).toHaveLength(101)
        })
      })

      describe('asking before the save', () => {
        const preview = (body: unknown) =>
          app.request(url('/api/workflows/wf-1/versions/entry-preview'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
        const mine = async () => {
          await mockDb.upsertWorkflowFile({
            id: 'f-mine',
            workflowId: 'wf-1',
            path: 'handlers/fetch.ts',
            source: '// mine',
            hash: contentHash('// mine'),
            size: 7,
          })
        }

        it('names the changed fetch.ts and old deploy schedules a new node replaces', async () => {
          await post(validIR)
          await mine()
          await mockDb.upsertDeploymentConfig({
            id: 'dc-1',
            workflowId: 'wf-1',
            connectionId: 'conn-1',
            provider: 'cloudflare',
            config: '{"cronTriggers":["0 * * * *"]}',
          })
          const res = await preview({ trigger: http })
          expect(res.status).toBe(200)
          expect(await res.json()).toEqual({
            notices: [
              { kind: 'trigger-added', replaces: ['handlers/fetch.ts'], deploySchedules: true },
            ],
          })
          // The preview wrote nothing.
          expect(await files()).toEqual({ 'handlers/fetch.ts': '// mine' })
        })

        it('replaces a changed fetch.ts only on a confirmed save', async () => {
          const first = await post(validIR)
          let { graphHash: base } = (await first.json()) as { graphHash: string }
          await mine()
          const kept = await post({ ...validIR, trigger: http }, base)
          expect(kept.ok).toBe(true)
          expect(await files()).toEqual({ 'handlers/fetch.ts': '// mine' })
          base = ((await kept.json()) as { graphHash: string }).graphHash
          // Removed and added again, this time confirmed.
          const gone = await post(validIR, base)
          base = ((await gone.json()) as { graphHash: string }).graphHash
          const confirmed = await app.request(url('/api/workflows/wf-1/versions'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ir: { ...validIR, trigger: http },
              baseGraphHash: base,
              replaceEntries: ['handlers/fetch.ts'],
            }),
          })
          expect(confirmed.ok).toBe(true)
          expect(await files()).toEqual({ 'handlers/fetch.ts': triggerFetchScaffold() })
        })

        it('says with the save what removing a configured node does', async () => {
          const withInputs = {
            ...scheduled,
            inputs: [{ name: 'email', type: 'string', required: false }],
          }
          const first = await post({ ...validIR, trigger: withInputs })
          const { graphHash: base } = (await first.json()) as { graphHash: string }
          const res = await post(validIR, base)
          expect(((await res.json()) as { triggerNotices: unknown }).triggerNotices).toEqual([
            {
              kind: 'trigger-removed',
              inputs: 1,
              schedules: 1,
              stillImporting: [],
              unscheduled: [],
            },
          ])
        })

        it('still answers with the saved version when the notices can’t be read', async () => {
          await post(validIR)
          const spy = vi
            .spyOn(mockDb, 'hasDeploySettingList')
            .mockRejectedValueOnce(new Error('db down'))
          const res = await post({ ...validIR, trigger: http })
          spy.mockRestore()
          expect(res.ok).toBe(true)
          expect(await res.json()).not.toHaveProperty('triggerNotices')
        })

        it('refuses a trigger nested past the limit without overflowing', async () => {
          // Written as text: too deep for JSON.stringify, as a hostile body would be.
          const levels = 5000
          const shape = `${'{"type":"array","items":'.repeat(levels)}{"type":"string"}${'}'.repeat(levels)}`
          const res = await app.request(url('/api/workflows/wf-1/versions/entry-preview'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: `{"trigger":{"inputs":[{"name":"deep","type":"array","items":${shape}}]}}`,
          })
          expect(res.status).toBe(400)
        })

        it('writes back an entry file the node needs when a commit would drop it', async () => {
          await post({ ...validIR, trigger: http })
          await mockDb.deleteWorkflowFile({ workflowId: 'wf-1', path: 'handlers/fetch.ts' })
          const res = await app.request(url('/api/workflows/wf-1/versions/commit'), {
            method: 'POST',
          })
          expect(res.ok).toBe(true)
          expect(await files()).toEqual({ 'handlers/fetch.ts': triggerFetchScaffold() })
        })

        it('never seeds handler modules beside a handlers.ts the save finds', async () => {
          const reads = await readForSave(mockDb, 'wf-1')
          const annotated = '// @fetch\nexport async function f() {}'
          const stored = {
            id: 'f-ann',
            workflowId: 'wf-1',
            path: 'handlers.ts',
            source: annotated,
            hash: contentHash(annotated),
            size: annotated.length,
          }
          await mockDb.upsertWorkflowFile(stored)
          const result = await persistVersion(
            mockDb,
            {
              workflowId: 'wf-1',
              ir: { ...validIR, trigger: http } as never,
              userId: TEST_USER_ID,
              seeds: toWorkflowFileRows('wf-1', [
                { path: 'handlers/fetch.ts', source: triggerFetchScaffold() },
              ]),
            },
            // This attempt's read already holds handlers.ts (stored meanwhile).
            {
              ...reads,
              files: [...reads.files, { ...stored, createdAt: '', updatedAt: '' } as never],
            },
          )
          expect(result.status).toBeLessThan(300)
          expect(Object.keys(await files())).toEqual(['handlers.ts'])
        })

        it('flags an edit that stops fetch.ts calling the node', async () => {
          await post({ ...validIR, trigger: http })
          const res = await preview({
            trigger: http,
            files: [{ path: 'handlers/fetch.ts', source: 'export default () => new Response()' }],
          })
          expect(await res.json()).toEqual({
            notices: [{ kind: 'entry-edited', path: 'handlers/fetch.ts', callsTrigger: false }],
          })
        })
      })
    })

    it('refuses a Trigger node with a broken input, naming it', async () => {
      const res = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ir: { ...validIR, trigger: { inputs: [{ name: 'my-email', type: 'string' }] } },
        }),
      })
      expect(res.status).toBe(400)
      expect(JSON.stringify(await res.json())).toContain('my-email')
    })

    it('does not seed the entry when the document brings a handler file or legacy trigger code', async () => {
      const res = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ir: {
            ...validIR,
            runtime: {
              files: [
                { path: 'handlers/fetch.ts', source: 'export default async () => new Response()' },
              ],
            },
          },
        }),
      })
      expect(res.status).toBe(201)
      const project = await app.request(url('/api/workflows/wf-1/project'))
      const body = (await project.json()) as { files: { path: string }[] }
      expect(body.files.map((f) => f.path)).toEqual(['handlers/fetch.ts'])
      const file = await app.request(url('/api/workflows/wf-1/files/handlers/fetch.ts'))
      expect(((await file.json()) as { source: string }).source).toBe(
        'export default async () => new Response()',
      )
    })

    it('does not seed the entry when the first save lost its race to another first save', async () => {
      // Security review round 1 (L6): the seed was decided against an empty
      // read; another first save (here one with a legacy handlers.ts) landing
      // between the read and the write must not get an entry beside it.
      const spy = vi.spyOn(mockDb, 'createVersion').mockImplementationOnce(async () => {
        spy.mockRestore()
        const other = await mockDb.createVersion({
          id: 'v-other',
          workflowId: 'wf-1',
          ir: JSON.stringify({
            ...validIR,
            runtime: { triggerCode: '@fetch function handler() {}' },
          }),
          version: 1,
        })
        await mockDb.updateWorkflow('wf-1', { currentVersionId: other.id })
        await mockDb.upsertWorkflowFile({
          id: 'f-legacy',
          workflowId: 'wf-1',
          path: 'handlers.ts',
          source: '@fetch function handler() {}',
          hash: 'h-legacy',
          size: 28,
        })
        throw Object.assign(new Error('UNIQUE constraint failed: workflow_versions'), {
          code: 'SQLITE_CONSTRAINT_UNIQUE',
        })
      })
      const res = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir: validIR }),
      })
      expect([200, 201]).toContain(res.status)
      expect((await mockDb.listWorkflowFiles('wf-1')).map((f) => f.path)).toEqual(['handlers.ts'])
    })

    it('does not seed the entry, and still saves, when the workflow keeps legacy trigger code in its setting', async () => {
      await mockDb.updateWorkflow('wf-1', { triggerCode: 'return new Response("legacy")' })
      const res = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir: validIR }),
      })
      expect(res.status).toBe(201)
      const project = await app.request(url('/api/workflows/wf-1/project'))
      const body = (await project.json()) as { files: { path: string }[] }
      expect(body.files.map((f) => f.path)).toEqual([])
    })

    it('refuses inline trigger code larger than a project file may be, and stores nothing', async () => {
      const res = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir: { ...validIR, runtime: { triggerCode: 'x'.repeat(512_001) } } }),
      })
      expect(res.status).toBe(422)
      expect(await res.json()).toMatchObject({
        details: [{ message: '"handlers.ts" exceeds 512000 bytes' }],
      })
      expect(await mockDb.listWorkflowFiles('wf-1')).toEqual([])
    })

    it('treats re-posting a body-shaped document stored before steps were modules as unchanged', async () => {
      // Review round 1 (L9): the save normalised the posted document and then
      // compared it with the stored body form, so an idempotent retry of an
      // old document created a version that differed only by normalisation.
      const bodyShaped = {
        ...validIR,
        nodes: validIR.nodes.map((n) =>
          n.type === 'step' ? { ...n, data: { ...n.data, code: 'return { id: 1 };' } } : n,
        ),
      }
      const stored = await mockDb.createVersion({
        id: 'v-body',
        workflowId: 'wf-1',
        ir: JSON.stringify(bodyShaped),
      })
      await mockDb.updateWorkflow('wf-1', { currentVersionId: stored.id })
      const res = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir: bodyShaped }),
      })
      expect(res.status).toBe(200)
      expect(((await res.json()) as { id: string }).id).toBe('v-body')
    })

    it('stores a body-shaped step as the module the worker imports', async () => {
      const res = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir: validIR }),
      })
      expect(res.status).toBe(201)
      const body = (await res.json()) as { ir: unknown }
      const ir = (typeof body.ir === 'string' ? JSON.parse(body.ir) : body.ir) as {
        nodes: { data: { code: string } }[]
      }
      expect(ir.nodes[0]!.data.code).toBe(
        'export default async function hello({ env, event, inputs, ctx }) {\n  return 1;\n}\n',
      )
    })

    it('refuses a step whose default function is not named after the step', async () => {
      const res = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ir: {
            ...validIR,
            nodes: [
              {
                ...validIR.nodes[0],
                data: {
                  code: 'export default async function other({ env, event, inputs, ctx }) { return 1; }',
                },
              },
            ],
          },
        }),
      })
      expect(res.status).toBe(400)
      const body = (await res.json()) as { error: string; details: unknown[] }
      expect(body.error).toBe('Invalid IR')
      expect(body.details).toEqual([
        {
          path: 'nodes.step-1.data.code',
          nodeId: 'step-1',
          message:
            'The function must be named `hello`, the step’s name as code reads it (it is `other`).',
        },
      ])
    })

    it('refuses what the generated code could not run, as the editor’s Save does', async () => {
      const at = (id: string, type: string, data: Record<string, unknown>) => ({
        ...validIR.nodes[0],
        id,
        name: id,
        type,
        data,
      })
      const res = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ir: {
            ...validIR,
            nodes: [
              at('each_invoice', 'loop', {
                loopType: 'forEach',
                collection: '[1, 2]',
                itemVar: 'invoice',
              }),
              // Inline code in a loop's body: it takes the loop's own stop
              // flag, and its `return` would end the loop on the first round.
              at('tally_item', 'step', {
                inline: true,
                code: 'const _loop_exit = invoice ? 1 : 0\nreturn { counted: _loop_exit }',
              }),
            ],
            edges: [{ id: 'body', source: 'each_invoice', target: 'tally_item', label: 'body' }],
            entryNodeId: 'each_invoice',
          },
        }),
      })
      expect(res.status).toBe(400)
      const body = (await res.json()) as { error: string; details: { message: string }[] }
      expect(body.error).toBe('Invalid IR')
      expect(body.details.map((problem) => problem.message)).toEqual([
        'Inline step "tally_item" declares `_loop_exit`, which generated code uses. Rename it.',
        'Inline step "tally_item" returns while more is still to run: the `return` ends the run (or the loop or parallel path it is in) there and skips the rest. Remove the `return`, or make it a module step.',
      ])
      const stored = await mockDb.listVersionsByWorkflow('wf-1')
      expect(stored.data).toEqual([])
    })

    it('refuses an arm that leads straight into a node another path also reaches', async () => {
      const at = (id: string, name: string, type = 'step') => ({
        ...validIR.nodes[0],
        id,
        name,
        type,
        data: type === 'step' ? { code: 'return 1;' } : {},
      })
      const res = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ir: {
            ...validIR,
            // A parallel's arms don't run their meeting point inside each arm.
            nodes: [at('br', 'Paid', 'parallel'), at('late', 'Late'), at('ship', 'Ship')],
            edges: [
              { id: 'a', source: 'br', target: 'ship' },
              { id: 'b', source: 'br', target: 'late' },
              { id: 'ls', source: 'late', target: 'ship' },
            ],
            entryNodeId: 'br',
          },
        }),
      })
      expect(res.status).toBe(400)
      const body = (await res.json()) as { details: { path: string; message: string }[] }
      expect(body.details).toContainEqual({
        path: 'edges.a',
        nodeId: 'br',
        message:
          'Paid’s path leads straight into Ship, which another path also reaches. Add a node between them first.',
      })
    })

    it('refuses a first save that seeds a generated project path', async () => {
      const res = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ir: {
            ...validIR,
            runtime: { files: [{ path: 'awaitstep/util.ts', source: 'export const x = 1' }] },
          },
        }),
      })
      expect(res.status).toBe(422)
      const body = (await res.json()) as { details: { path: string; message: string }[] }
      expect(body.details).toContainEqual(expect.objectContaining({ path: 'awaitstep/util.ts' }))
    })

    it('refuses a first save that seeds a file under steps/, the step-source folder', async () => {
      const res = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ir: {
            ...validIR,
            runtime: { files: [{ path: 'steps/k3j9x_a1b2c3.ts', source: 'return 1' }] },
          },
        }),
      })
      expect(res.status).toBe(422)
      const body = (await res.json()) as { details: { path: string; message: string }[] }
      expect(body.details).toEqual([
        {
          path: 'steps/k3j9x_a1b2c3.ts',
          message: 'is step code; edit the step under steps/ or on the canvas',
        },
      ])
    })

    it('keeps writing names as typed in a workflow saved so, whatever a later save leaves out', async () => {
      const save = async (returned: number, extra: object = {}) => {
        const [first, ...rest] = validIR.nodes
        const code = `export default async function Hello() {\n  return ${returned}\n}\n`
        const nodes = [{ ...first!, data: { code } }, ...rest]
        const res = await app.request(url('/api/workflows/wf-1/versions'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ir: { ...validIR, ...extra, nodes } }),
        })
        return res.status
      }
      // Asked for nothing, a first version is lowercase: `Hello` would be another step’s name.
      expect(await save(1)).toBe(400)
      expect(await save(1, { nameStyle: 'typed' })).toBe(201)
      expect(await save(2)).toBe(200)
    })

    it('returns existing version when IR has not changed', async () => {
      await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir: validIR }),
      })

      const res = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir: validIR }),
      })
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.version).toBe(1)
    })

    it('overwrites undeployed version when IR changes', async () => {
      await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir: validIR }),
      })

      const res = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir: modifiedIR }),
      })
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.version).toBe(1)
    })

    describe('after a deploy (on any account)', () => {
      const save = (ir: unknown) =>
        app.request(url('/api/workflows/wf-1/versions'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ir }),
        })
      const deploy = (id: string, versionId: string, connectionId: string, status = 'success') =>
        mockDb.createDeployment({
          id,
          workflowId: 'wf-1',
          versionId,
          versionNumber: 1,
          connectionId,
          serviceName: 'svc',
          status,
        })

      it('starts a new version when the latest went out on one account and another rolled back', async () => {
        const first = (await (await save(validIR)).json()) as { id: string }
        await deploy('dep-a', first.id, 'conn-a')
        // conn-b's newest deploy is older work: the save must not key off it.
        await deploy('dep-b', 'v-older', 'conn-b')
        const res = await save(modifiedIR)
        expect(res.status).toBe(201)
        expect(((await res.json()) as { version: number }).version).toBe(2)
        expect(storedVersion(first.id)?.ir).toContain('Hello')
      })

      it('starts a new version when the latest was taken down everywhere', async () => {
        const first = (await (await save(validIR)).json()) as { id: string }
        await deploy('dep-a', first.id, 'conn-a')
        await mockDb.takeDownDeploymentsOnConnection(
          'wf-1',
          'conn-a',
          new Date(Date.now() + 1000).toISOString(),
          TEST_USER_ID,
        )
        const res = await save(modifiedIR)
        expect(res.status).toBe(201)
        expect(((await res.json()) as { version: number }).version).toBe(2)
      })

      it('saves over a latest version whose only deploy failed', async () => {
        const first = (await (await save(validIR)).json()) as { id: string }
        await deploy('dep-a', first.id, 'conn-a', 'failed')
        const res = await save(modifiedIR)
        expect(res.status).toBe(200)
        expect(((await res.json()) as { id: string }).id).toBe(first.id)
      })
    })

    it('returns 404 for another projects workflow', async () => {
      await mockDb.createWorkflow({
        id: 'wf-other',
        projectId: 'other-project',
        createdBy: 'other-user',
        name: 'Secret',
      })

      const res = await app.request(url('/api/workflows/wf-other/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir: validIR }),
      })
      expect(res.status).toBe(404)
    })
  })

  describe('who saved a version', () => {
    it('stamps the saver on a new version, and the new saver on one saved over', async () => {
      const first = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir: validIR }),
      })
      const created = await first.json()
      expect(created.createdBy).toBe(TEST_USER_ID)
      // Undeployed, so the next save overwrites it in place: still stamped, and dated now.
      patchStoredVersion(created.id, {
        createdBy: 'someone-else',
        createdAt: '2026-01-01T00:00:00.000Z',
      })
      const second = await app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir: modifiedIR }),
      })
      const saved = await second.json()
      expect(saved.createdBy).toBe(TEST_USER_ID)
      expect(saved.createdAt > '2026-01-01T00:00:00.000Z').toBe(true)
    })

    it('lists versions for a workflow', async () => {
      await mockDb.createVersion({ id: 'v-1', workflowId: 'wf-1', version: 1, ir: '{}' })
      await mockDb.createVersion({ id: 'v-2', workflowId: 'wf-1', version: 2, ir: '{}' })

      const res = await app.request(url('/api/workflows/wf-1/versions'))
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.data).toHaveLength(2)
    })
  })

  describe('GET /api/workflows/:workflowId/versions/:versionId', () => {
    it('returns a specific version', async () => {
      await mockDb.createVersion({ id: 'v-1', workflowId: 'wf-1', version: 1, ir: '{"test":true}' })

      const res = await app.request(url('/api/workflows/wf-1/versions/v-1'))
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.ir).toBe('{"test":true}')
    })

    it('returns 404 for version from different workflow', async () => {
      await mockDb.createWorkflow({
        id: 'wf-2',
        projectId: TEST_PROJECT_ID,
        createdBy: TEST_USER_ID,
        name: 'Other',
      })
      await mockDb.createVersion({ id: 'v-1', workflowId: 'wf-2', version: 1, ir: '{}' })

      const res = await app.request(url('/api/workflows/wf-1/versions/v-1'))
      expect(res.status).toBe(404)
    })
  })

  describe('PATCH /api/workflows/:workflowId/versions/:versionId', () => {
    const lock = (path: string, locked: boolean) =>
      app.request(url(path), {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ locked }),
      })

    it('locks and unlocks in one write, answering the version without its graph', async () => {
      await mockDb.createVersion({ id: 'v-1', workflowId: 'wf-1', version: 1, ir: '{"test":true}' })
      const read = vi.spyOn(mockDb, 'getWorkflowVersion')

      const res = await lock('/api/workflows/wf-1/versions/v-1', true)
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body).toEqual({
        id: 'v-1',
        workflowId: 'wf-1',
        version: 1,
        locked: 1,
        createdAt: body.createdAt,
      })
      // Neither read before the write nor after it.
      expect(read).not.toHaveBeenCalled()
      read.mockRestore()
      expect(storedVersion('v-1')!.ir).toBe('{"test":true}')

      expect((await (await lock('/api/workflows/wf-1/versions/v-1', false)).json()).locked).toBe(0)
    })

    it('is not found for another workflow’s version, which stays as it was', async () => {
      await mockDb.createWorkflow({
        id: 'wf-2',
        projectId: TEST_PROJECT_ID,
        createdBy: TEST_USER_ID,
        name: 'Other',
      })
      await mockDb.createVersion({ id: 'v-2', workflowId: 'wf-2', version: 1, ir: '{}' })
      expect((await lock('/api/workflows/wf-1/versions/v-2', true)).status).toBe(404)
      expect((await lock('/api/workflows/wf-1/versions/v-none', true)).status).toBe(404)
      expect(storedVersion('v-2')!.locked).toBe(0)
    })
  })

  describe('DELETE /api/workflows/:id/versions/:versionId keeps the newest three', () => {
    beforeEach(async () => {
      for (const n of [1, 2, 3, 4, 5]) {
        await mockDb.createVersion({ id: `v-${n}`, workflowId: 'wf-1', ir: '{}' })
      }
      await mockDb.updateWorkflow('wf-1', { currentVersionId: 'v-5' })
    })

    const remove = (id: string) =>
      app.request(url(`/api/workflows/wf-1/versions/${id}`), { method: 'DELETE' })

    it('refuses the three newest, with why', async () => {
      for (const id of ['v-3', 'v-4']) {
        const res = await remove(id)
        expect(res.status).toBe(400)
        expect((await res.json()).error).toBe(
          'Keep the 3 newest versions: they are what a bad deploy rolls back to',
        )
      }
      expect((await (await remove('v-5')).json()).error).toBe(
        'You can’t delete the current version.',
      )
      expect(storedVersion('v-3')).not.toBeNull()
    })

    it('refuses an older one still live on an account, and deletes it once that account moved on', async () => {
      await mockDb.createDeployment({
        id: 'dep-old',
        workflowId: 'wf-1',
        versionId: 'v-2',
        versionNumber: 2,
        connectionId: 'conn-1',
        serviceName: 'svc',
        status: 'success',
      })
      await mockDb.createDeployment({
        id: 'dep-new',
        workflowId: 'wf-1',
        versionId: 'v-5',
        versionNumber: 5,
        connectionId: 'conn-2',
        serviceName: 'svc',
        status: 'success',
      })
      // v-2 is older than the newest deploy, but still what conn-1 runs.
      const refused = await remove('v-2')
      expect(refused.status).toBe(400)
      expect((await refused.json()).error).toBe(
        'You can’t delete a version that is live or being deployed.',
      )
      await mockDb.createDeployment({
        id: 'dep-replace',
        workflowId: 'wf-1',
        versionId: 'v-5',
        versionNumber: 5,
        connectionId: 'conn-1',
        serviceName: 'svc',
        status: 'success',
      })
      expect((await remove('v-2')).status).toBe(200)
      expect(storedVersion('v-2')).toBeNull()
    })

    it('deletes one only in history after a takedown', async () => {
      await mockDb.createDeployment({
        id: 'dep-old',
        workflowId: 'wf-1',
        versionId: 'v-2',
        versionNumber: 2,
        connectionId: 'conn-1',
        serviceName: 'svc',
        status: 'success',
      })
      await mockDb.takeDownDeploymentsOnConnection(
        'wf-1',
        'conn-1',
        new Date(Date.now() + 1000).toISOString(),
        TEST_USER_ID,
      )
      expect((await remove('v-2')).status).toBe(200)
    })
  })

  describe('the audit log (B7)', () => {
    it('records a revert and a version deletion with the version number', async () => {
      const v1 = await mockDb.createVersion({
        id: 'v-1',
        workflowId: 'wf-1',
        ir: JSON.stringify(validIR),
      })
      const v2 = await mockDb.createVersion({
        id: 'v-2',
        workflowId: 'wf-1',
        ir: JSON.stringify(modifiedIR),
      })
      // Two more, so v2 is past the newest three once the revert adds one.
      await mockDb.createVersion({ id: 'v-3', workflowId: 'wf-1', ir: JSON.stringify(validIR) })
      const v4 = await mockDb.createVersion({
        id: 'v-4',
        workflowId: 'wf-1',
        ir: JSON.stringify(validIR),
      })
      await mockDb.updateWorkflow('wf-1', { currentVersionId: v4.id })

      const reverted = await app.request(url(`/api/workflows/wf-1/versions/${v1.id}/revert`), {
        method: 'POST',
      })
      expect(reverted.status).toBe(201)
      // The new version a revert makes is the reverter's.
      expect((await reverted.json()).createdBy).toBe(TEST_USER_ID)
      const deleted = await app.request(url(`/api/workflows/wf-1/versions/${v2.id}`), {
        method: 'DELETE',
      })
      expect(deleted.status).toBe(200)

      expect(
        recordedAuditEvents().map((e) => [e.event, e.kind, e.target, e.detail, e.level]),
      ).toEqual([
        ['version.revert', 'deploy', 'Test', `To v${v1.version} · Dashboard`, 'workspace'],
        ['version.delete', 'danger', `Test v${v2.version}`, 'Dashboard', 'workspace'],
      ])
    })

    it('records nothing for a refused deletion', async () => {
      const v1 = await mockDb.createVersion({
        id: 'v-1',
        workflowId: 'wf-1',
        ir: JSON.stringify(validIR),
      })
      await mockDb.updateWorkflow('wf-1', { currentVersionId: v1.id })
      const res = await app.request(url(`/api/workflows/wf-1/versions/${v1.id}`), {
        method: 'DELETE',
      })
      expect(res.status).toBe(400)
      expect(recordedAuditEvents()).toEqual([])
    })
  })

  describe('the save precondition (baseGraphHash)', () => {
    const post = (body: unknown) =>
      app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    const stored = async (id: string) => storedVersion(id)!.ir

    it('answers every save with the graph hash of what is stored, which /full and /project repeat', async () => {
      const res = await post({ ir: validIR })
      const created = await res.json()
      expect(created.graphHash).toBe(graphHash(await stored(created.id)))
      const full = await (await app.request(url('/api/workflows/wf-1/full'))).json()
      expect(full.version.id).toBe(created.id)
      expect(full.graphHash).toBe(created.graphHash)
      const listing = await (await app.request(url('/api/workflows/wf-1/project'))).json()
      expect(listing.version).toEqual({ id: created.id, graphHash: created.graphHash })
    })

    it('takes a save that names no version only while the workflow has none', async () => {
      const first = await post({ ir: validIR, baseGraphHash: null })
      expect(first.status).toBe(201)
      const created = await first.json()

      const second = await post({ ir: modifiedIR, baseGraphHash: null })
      expect(second.status).toBe(409)
      expect(await second.json()).toMatchObject({ currentGraphHash: created.graphHash })
      expect(await stored(created.id)).not.toContain('Modified')
    })

    it('reports no hash while the workflow has no version, and refuses a save that names one', async () => {
      const full = await (await app.request(url('/api/workflows/wf-1/full'))).json()
      expect(full).toMatchObject({ version: null, graphHash: null })
      const listing = await (await app.request(url('/api/workflows/wf-1/project'))).json()
      expect(listing.version).toBeNull()

      const res = await post({ ir: validIR, baseGraphHash: 'deadbeefdeadbeef' })
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({
        error: 'This workflow changed since it was loaded',
        currentVersionId: null,
        currentGraphHash: null,
      })
      expect((await mockDb.listVersionsByWorkflow('wf-1')).data).toEqual([])
    })

    it('saves over the draft when the base is the latest graph, and moves the hash', async () => {
      const created = await (await post({ ir: validIR })).json()
      const res = await post({ ir: modifiedIR, baseGraphHash: created.graphHash })
      expect(res.status).toBe(200)
      const saved = await res.json()
      expect(saved.id).toBe(created.id)
      expect(saved.graphHash).not.toBe(created.graphHash)
      expect(saved.graphHash).toBe(graphHash(await stored(created.id)))
    })

    it('refuses a stale base with the current version and hash, leaving the row byte-identical', async () => {
      const created = await (await post({ ir: validIR })).json()
      const before = await stored(created.id)
      const res = await post({ ir: modifiedIR, baseGraphHash: 'deadbeefdeadbeef' })
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({
        error: 'This workflow changed since it was loaded',
        currentVersionId: created.id,
        currentGraphHash: created.graphHash,
      })
      expect(await stored(created.id)).toBe(before)
      expect((await mockDb.listVersionsByWorkflow('wf-1')).data).toHaveLength(1)
    })

    it('lets an unchanged IR through on a stale base: a retried save must not 409 on its own result', async () => {
      const created = await (await post({ ir: validIR })).json()
      const res = await post({ ir: validIR, baseGraphHash: 'deadbeefdeadbeef' })
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ id: created.id, graphHash: created.graphHash })
    })

    /**
     * A version saved before project files existed: its document still
     * carries the dependencies setting, so a save echoing it is not stale
     * and would seed package.json. What the tests below hold back is that
     * seed.
     */
    async function legacyFirstVersion() {
      const version = await mockDb.createVersion({
        id: 'v-legacy',
        workflowId: 'wf-1',
        ir: JSON.stringify({ ...validIR, runtime: { dependencies: { zod: '^4.0.0' } } }),
      })
      await mockDb.updateWorkflow('wf-1', { currentVersionId: version.id })
      const full = await (await app.request(url('/api/workflows/wf-1/full'))).json()
      return { id: version.id as string, graphHash: full.graphHash as string }
    }

    it('writes nothing on a 409, not even the files the IR would seed', async () => {
      const legacy = await legacyFirstVersion()
      const withDeps = { ...modifiedIR, runtime: { dependencies: { zod: '^4.0.0' } } }
      const stale = await post({ ir: withDeps, baseGraphHash: 'deadbeefdeadbeef' })
      expect(stale.status).toBe(409)
      expect(await mockDb.listWorkflowFiles('wf-1')).toEqual([])

      const current = await post({ ir: withDeps, baseGraphHash: legacy.graphHash })
      expect(current.status).toBe(200)
      expect((await mockDb.listWorkflowFiles('wf-1')).map((f) => f.path)).toEqual(['package.json'])
      expect(JSON.parse(await stored(legacy.id)).runtime?.dependencies).toBeUndefined()
    })

    it('writes no seeds either when the write loses a race and the retry answers 409', async () => {
      const legacy = await legacyFirstVersion()
      const moved = { ...validIR, nodes: [{ ...validIR.nodes[0]!, name: 'Moved' }] }
      const spy = beforeNextWrite(async (latest) => {
        patchStoredVersion(latest.id, { ir: JSON.stringify(moved) })
      })
      try {
        const withDeps = { ...modifiedIR, runtime: { dependencies: { zod: '^4.0.0' } } }
        const res = await post({ ir: withDeps, baseGraphHash: legacy.graphHash })
        expect(res.status).toBe(409)
        expect(await mockDb.listWorkflowFiles('wf-1')).toEqual([])
      } finally {
        spy.mockRestore()
      }
    })

    it('never seeds over a file another writer created between the read and the write', async () => {
      const legacy = await legacyFirstVersion()
      const spy = beforeNextWrite(async () => {
        await mockDb.upsertWorkflowFile({
          id: 'theirs',
          workflowId: 'wf-1',
          path: 'package.json',
          source: '{"dependencies":{"theirs":"1.0.0"}}',
          hash: 'h-theirs',
          size: 36,
        })
      })
      try {
        const withDeps = { ...modifiedIR, runtime: { dependencies: { zod: '^4.0.0' } } }
        const res = await post({ ir: withDeps, baseGraphHash: legacy.graphHash })
        expect(res.status).toBe(200)
        const file = await mockDb.getWorkflowFile('wf-1', 'package.json')
        expect(file?.source).toBe('{"dependencies":{"theirs":"1.0.0"}}')
      } finally {
        spy.mockRestore()
      }
    })

    it('never re-seeds a file from a stale document once a stored version has dropped the setting', async () => {
      // v1 arrives with inline dependencies: package.json is seeded and the
      // stored document drops the setting, since the file owns it now.
      const withDeps = { ...validIR, runtime: { dependencies: { zod: '^4.0.0' } } }
      const created = await (await post({ ir: withDeps })).json()
      expect((await mockDb.listWorkflowFiles('wf-1')).map((f) => f.path)).toEqual(['package.json'])
      expect(JSON.parse(await stored(created.id)).runtime?.dependencies).toBeUndefined()

      // Code deletes the file (a files-only commit: neither the version id
      // nor the graph hash moves, so a tab still holding v1's document sees
      // nothing to refetch).
      const removed = await app.request(url('/api/workflows/wf-1/files/package.json'), {
        method: 'DELETE',
      })
      expect(removed.status).toBe(204)
      await app.request(url('/api/workflows/wf-1/versions/commit'), { method: 'POST' })
      const base = (await (await app.request(url('/api/workflows/wf-1/full'))).json()).graphHash

      // That tab saves a step: the document it posts still carries the
      // dependencies v1 had. The file used to come back from it.
      const stale = { ...modifiedIR, runtime: { dependencies: { zod: '^4.0.0' } } }
      const res = await post({ ir: stale, baseGraphHash: base })
      expect(res.status).toBe(200)
      expect(await mockDb.listWorkflowFiles('wf-1')).toEqual([])
      const saved = JSON.parse(await stored(created.id))
      expect(saved.runtime?.dependencies).toBeUndefined()
      expect(saved.nodes[0].name).toBe('Modified')
    })

    it('treats a stale legacy block alone as no change: no new version, nothing seeded', async () => {
      const created = await (await post({ ir: validIR })).json()
      const res = await post({
        ir: { ...validIR, runtime: { triggerCode: '@fetch function ghost() {}' } },
        baseGraphHash: created.graphHash,
      })
      expect(res.status).toBe(200)
      expect((await res.json()).id).toBe(created.id)
      // Only the entry a fresh first save seeds; the stale legacy block seeds nothing.
      expect((await mockDb.listWorkflowFiles('wf-1')).map((f) => f.path)).toEqual([
        'handlers/fetch.ts',
      ])
      expect(await stored(created.id)).not.toContain('ghost')
    })

    it('still seeds handlers.ts for a legacy version that carries trigger code, and only that', async () => {
      // A workflow saved before project files existed: the stored document
      // still carries the setting, so a client echoing it is not stale.
      const legacy = {
        ...validIR,
        runtime: { triggerCode: '@fetch function handler() {}', dependencies: { zod: '^4.0.0' } },
      }
      const version = await mockDb.createVersion({
        id: 'v-legacy',
        workflowId: 'wf-1',
        ir: JSON.stringify(legacy),
      })
      await mockDb.updateWorkflow('wf-1', { currentVersionId: version.id })
      const base = (await (await app.request(url('/api/workflows/wf-1/full'))).json()).graphHash

      const res = await post({
        ir: { ...modifiedIR, runtime: legacy.runtime },
        baseGraphHash: base,
      })
      expect(res.status).toBe(200)
      expect((await mockDb.listWorkflowFiles('wf-1')).map((f) => f.path)).toEqual([
        'handlers.ts',
        'package.json',
      ])
      const saved = JSON.parse(await stored('v-legacy')).runtime
      expect(saved.triggerCode).toBeUndefined()
      expect(saved.dependencies).toBeUndefined()
    })

    it('trusts nothing from a stored row it cannot read: the client’s legacy block seeds no file', async () => {
      const version = await mockDb.createVersion({ id: 'v-raw', workflowId: 'wf-1', ir: '{' })
      await mockDb.updateWorkflow('wf-1', { currentVersionId: version.id })
      const res = await post({ ir: { ...validIR, runtime: { dependencies: { zod: '^4.0.0' } } } })
      expect(res.status).toBe(200)
      expect(await mockDb.listWorkflowFiles('wf-1')).toEqual([])
      expect(JSON.parse(await stored('v-raw')).runtime).toBeUndefined()
    })

    it('never re-seeds the project from a stale file snapshot once Code deleted the files', async () => {
      // An import: the first version carries the files and seeds the table.
      const imported = {
        ...validIR,
        runtime: { files: [{ path: 'lib/a.ts', source: 'export const a = 1' }] },
      }
      const created = await (await post({ ir: imported })).json()
      expect((await mockDb.listWorkflowFiles('wf-1')).map((f) => f.path)).toEqual(['lib/a.ts'])

      // Code deletes every file and commits: the table is empty, the latest
      // version's snapshot is gone, and neither the id nor the graph moved.
      const removed = await app.request(url('/api/workflows/wf-1/files/lib/a.ts'), {
        method: 'DELETE',
      })
      expect(removed.status).toBe(204)
      await app.request(url('/api/workflows/wf-1/versions/commit'), { method: 'POST' })
      expect(JSON.parse(await stored(created.id)).runtime?.files).toBeUndefined()

      // A client still holding the imported document saves a change: the
      // snapshot it carries used to be taken for an import again.
      const res = await post({
        ir: { ...modifiedIR, runtime: imported.runtime },
        baseGraphHash: created.graphHash,
      })
      expect(res.status).toBe(200)
      expect(await mockDb.listWorkflowFiles('wf-1')).toEqual([])
      expect(JSON.parse(await stored(created.id)).runtime?.files).toBeUndefined()
    })

    it('holds an import to the handler rules a PUT would apply: a look-alike handler name is refused', async () => {
      // The schema already refuses handlers.ts beside modules, duplicate
      // roles and a bad manifest (400); a module that would silently never
      // run is a write-time rule, which the seed path now shares with PUT.
      const res = await post({
        ir: {
          ...validIR,
          runtime: {
            files: [
              { path: 'lib/a.ts', source: 'export const a = 1' },
              { path: 'handlers/Fetch.ts', source: 'export default async () => new Response()' },
            ],
          },
        },
      })
      expect(res.status).toBe(422)
      expect(await res.json()).toEqual({
        error: 'Invalid project file path',
        details: [
          {
            path: 'handlers/Fetch.ts',
            message: expect.stringContaining('Did you mean handlers/fetch.ts'),
          },
        ],
      })
      expect((await mockDb.listVersionsByWorkflow('wf-1')).data).toEqual([])
      expect(await mockDb.listWorkflowFiles('wf-1')).toEqual([])
    })

    it('drops a handlers.ts seed when handler modules landed between the read and the write', async () => {
      const legacy = {
        ...validIR,
        runtime: { triggerCode: '@fetch function handler() {}' },
      }
      const version = await mockDb.createVersion({
        id: 'v-legacy',
        workflowId: 'wf-1',
        ir: JSON.stringify(legacy),
      })
      await mockDb.updateWorkflow('wf-1', { currentVersionId: version.id })
      const base = (await (await app.request(url('/api/workflows/wf-1/full'))).json()).graphHash
      const spy = beforeNextWrite(
        async () => {
          // A conversion to handler modules lands between this save's read
          // and its write; the save loses its race and re-reads.
          await mockDb.upsertWorkflowFile({
            id: 'f-mod',
            workflowId: 'wf-1',
            path: 'handlers/fetch.ts',
            source: 'export default async () => new Response()',
            hash: 'h-mod',
            size: 40,
          })
        },
        { lost: true },
      )
      try {
        const res = await post({
          ir: { ...modifiedIR, runtime: legacy.runtime },
          baseGraphHash: base,
        })
        expect(res.status).toBe(200)
        expect((await mockDb.listWorkflowFiles('wf-1')).map((f) => f.path)).toEqual([
          'handlers/fetch.ts',
        ])
        expect(JSON.parse(await stored('v-legacy')).runtime?.triggerCode).toBeUndefined()
      } finally {
        spy.mockRestore()
      }
    })

    it('does not care about metadata or project files in the base: only the graph counts', async () => {
      const created = await (await post({ ir: validIR })).json()
      await app.request(url('/api/workflows/wf-1/files/lib/x.ts'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'If-None-Match': '*' },
        body: JSON.stringify({ source: 'export const x = 1' }),
      })
      const res = await post({
        ir: { ...modifiedIR, metadata: { ...validIR.metadata, name: 'Renamed', version: 9 } },
        baseGraphHash: created.graphHash,
      })
      expect(res.status).toBe(200)
      const doc = JSON.parse(await stored(created.id))
      expect(doc.nodes[0].data.code).toBe(MODIFIED_MODULE)
      expect(withoutSeededEntry(doc.runtime.files)).toEqual([
        { path: 'lib/x.ts', source: 'export const x = 1' },
      ])
    })

    it('creates the next version when the latest is deployed and the base matches', async () => {
      const created = await (await post({ ir: validIR })).json()
      await mockDb.createDeployment({
        id: 'd-1',
        workflowId: 'wf-1',
        versionId: created.id,
        versionNumber: created.version,
        connectionId: 'c-1',
        serviceName: 's',
        status: 'success',
      })
      const res = await post({ ir: modifiedIR, baseGraphHash: created.graphHash })
      expect(res.status).toBe(201)
      const next = await res.json()
      expect(next.version).toBe(created.version + 1)
      expect(next.id).not.toBe(created.id)
      expect((await mockDb.getWorkflowById('wf-1'))!.currentVersionId).toBe(next.id)
      expect(await stored(created.id)).toContain('return 1;')
    })

    it('builds on the highest version number, not the most recently saved row', async () => {
      const v1 = await mockDb.createVersion({
        id: 'v-1',
        workflowId: 'wf-1',
        ir: JSON.stringify(validIR),
      })
      const v2 = await mockDb.createVersion({
        id: 'v-2',
        workflowId: 'wf-1',
        ir: JSON.stringify(modifiedIR),
      })
      patchStoredVersion(v2.id, { createdAt: '2020-01-01T00:00:00.000Z' })
      expect((await mockDb.listVersionsByWorkflow('wf-1')).data[0]!.id).toBe(v1.id)

      const full = await (await app.request(url('/api/workflows/wf-1/full'))).json()
      expect(full.version.id).toBe(v2.id)
      expect(full.versions[0].id).toBe(v1.id)
      const listing = await (await app.request(url('/api/workflows/wf-1/project'))).json()
      expect(listing.version.id).toBe(v2.id)

      // v2 holds modifiedIR: saving validIR with v1's hash as base is a stale base.
      const stale = await post({ ir: validIR, baseGraphHash: graphHash(JSON.stringify(validIR)) })
      expect(stale.status).toBe(409)
      const saved = await post({ ir: validIR, baseGraphHash: full.graphHash })
      expect(saved.status).toBe(200)
      expect((await saved.json()).id).toBe(v2.id)
    })

    it('re-reads and re-folds once after a lost race, so a files-only commit that landed is kept', async () => {
      const created = await (await post({ ir: validIR })).json()
      const spy = beforeNextWrite(async (latest) => {
        // Another request commits a new file into the version between this
        // save's read and its write: the text moves, the graph does not.
        await mockDb.upsertWorkflowFile({
          id: 'f-1',
          workflowId: 'wf-1',
          path: 'lib/late.ts',
          source: 'export const late = 1',
          hash: contentHash('export const late = 1'),
          size: 21,
        })
        patchStoredVersion(latest.id, {
          ir: JSON.stringify({
            ...JSON.parse(latest.ir),
            runtime: { files: [{ path: 'lib/late.ts', source: 'export const late = 1' }] },
          }),
        })
      })
      try {
        const res = await post({ ir: modifiedIR, baseGraphHash: created.graphHash })
        expect(res.status).toBe(200)
        expect(spy).toHaveBeenCalledTimes(2)
        const doc = JSON.parse(await stored(created.id))
        expect(doc.nodes[0].data.code).toBe(MODIFIED_MODULE)
        expect(withoutSeededEntry(doc.runtime.files)).toEqual([
          { path: 'lib/late.ts', source: 'export const late = 1' },
        ])
      } finally {
        spy.mockRestore()
      }
    })

    it('starts a new version when the draft went out on an account between the read and the write', async () => {
      const created = await (await post({ ir: validIR })).json()
      const spy = beforeNextWrite(async (latest) => {
        await mockDb.createDeployment({
          id: 'd-live',
          workflowId: 'wf-1',
          versionId: latest.id,
          versionNumber: 1,
          connectionId: 'conn-1',
          serviceName: 'svc',
          status: 'success',
        })
      })
      try {
        const res = await post({ ir: modifiedIR, baseGraphHash: created.graphHash })
        expect(res.status).toBe(201)
        const next = await res.json()
        expect(next.version).toBe(2)
        // What shipped stays as it shipped.
        expect(JSON.parse(await stored(created.id)).nodes[0].data.code).not.toBe(MODIFIED_MODULE)
        expect(JSON.parse(await stored(next.id)).nodes[0].data.code).toBe(MODIFIED_MODULE)
      } finally {
        spy.mockRestore()
      }
    })

    it('answers 409 with what is stored when the graph moved under a lost race', async () => {
      const created = await (await post({ ir: validIR })).json()
      const moved = { ...validIR, nodes: [{ ...validIR.nodes[0]!, name: 'Moved' }] }
      const spy = beforeNextWrite(async (latest) => {
        patchStoredVersion(latest.id, { ir: JSON.stringify(moved) })
      })
      try {
        const res = await post({ ir: modifiedIR, baseGraphHash: created.graphHash })
        expect(res.status).toBe(409)
        expect(await res.json()).toEqual({
          error: 'This workflow changed since it was loaded',
          currentVersionId: created.id,
          currentGraphHash: graphHash(JSON.stringify(moved)),
        })
        expect(spy).toHaveBeenCalledTimes(1)
        expect(JSON.parse(await stored(created.id)).nodes[0].name).toBe('Moved')
      } finally {
        spy.mockRestore()
      }
    })
  })

  describe('POST /api/workflows/:workflowId/versions/commit', () => {
    const commit = () => app.request(url('/api/workflows/wf-1/versions/commit'), { method: 'POST' })
    const putFile = (path: string, source: string) =>
      app.request(url(`/api/workflows/wf-1/files/${path}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'If-None-Match': '*' },
        body: JSON.stringify({ source }),
      })
    const save = (ir: unknown, baseGraphHash?: string) =>
      app.request(url('/api/workflows/wf-1/versions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir, baseGraphHash }),
      })
    const deploy = (versionId: string, versionNumber = 1) =>
      mockDb.createDeployment({
        id: 'd-1',
        workflowId: 'wf-1',
        versionId,
        versionNumber,
        connectionId: 'c-1',
        serviceName: 's',
        status: 'success',
      })

    it('has nothing to commit into before the first save', async () => {
      await putFile('lib/x.ts', 'export const x = 1')
      const res = await commit()
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'No version to commit into' })
    })

    it('folds the live files into the undeployed version in place, keeping the graph hash', async () => {
      const created = await (await save(validIR)).json()
      await putFile('lib/x.ts', 'export const x = 1')
      const res = await commit()
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.id).toBe(created.id)
      expect(body.graphHash).toBe(created.graphHash)
      expect(body.createdBy).toBe(TEST_USER_ID)
      const doc = JSON.parse(storedVersion(created.id)!.ir)
      expect(withoutSeededEntry(doc.runtime.files)).toEqual([
        { path: 'lib/x.ts', source: 'export const x = 1' },
      ])
      expect(doc.nodes).toEqual(JSON.parse(created.ir).nodes)
    })

    it('is a no-op when the version already holds the live files', async () => {
      const created = await (await save(validIR)).json()
      await putFile('lib/x.ts', 'export const x = 1')
      const first = await (await commit()).json()
      const before = storedVersion(created.id)!
      const res = await commit()
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ id: created.id, graphHash: first.graphHash })
      expect(storedVersion(created.id)).toEqual(before)
    })

    it('creates the next version when the current one is deployed', async () => {
      const created = await (await save(validIR)).json()
      await deploy(created.id)
      await putFile('lib/x.ts', 'export const x = 1')
      const res = await commit()
      expect(res.status).toBe(201)
      const next = await res.json()
      expect(next.version).toBe(created.version + 1)
      expect(next.graphHash).toBe(created.graphHash)
      expect((await mockDb.getWorkflowById('wf-1'))!.currentVersionId).toBe(next.id)
      const deployed = JSON.parse(storedVersion(created.id)!.ir)
      expect(withoutSeededEntry(deployed.runtime?.files)).toEqual([])
    })

    it('a canvas save after a commit succeeds on the base it loaded: files do not move the graph', async () => {
      const created = await (await save(validIR)).json()
      await putFile('lib/x.ts', 'export const x = 1')
      await commit()
      const res = await save(modifiedIR, created.graphHash)
      expect(res.status).toBe(200)
      const doc = JSON.parse(storedVersion(created.id)!.ir)
      expect(doc.nodes[0].data.code).toBe(MODIFIED_MODULE)
      expect(withoutSeededEntry(doc.runtime.files)).toEqual([
        { path: 'lib/x.ts', source: 'export const x = 1' },
      ])
    })

    it('a revert stores the version, its files and its uses as one unit', async () => {
      const v1 = await (await save(validIR)).json()
      await deploy(v1.id)
      await save(modifiedIR)
      const spy = vi.spyOn(mockDb, 'saveVersion')
      try {
        const res = await app.request(url(`/api/workflows/wf-1/versions/${v1.id}/revert`), {
          method: 'POST',
        })
        expect(res.status).toBe(201)
        expect(spy).toHaveBeenCalledTimes(1)
        const [unit] = spy.mock.calls[0]!
        const target = storedVersion(v1.id)!
        expect(unit.write).toMatchObject({ as: 'new', ir: target.ir })
        expect(unit.files).toBeDefined()
        expect(unit.uses).toEqual({ slugs: [], nodeItemIds: [] })
      } finally {
        spy.mockRestore()
      }
    })

    it('a revert answers with the new version’s graph hash', async () => {
      const v1 = await (await save(validIR)).json()
      await deploy(v1.id)
      await save(modifiedIR)
      const res = await app.request(url(`/api/workflows/wf-1/versions/${v1.id}/revert`), {
        method: 'POST',
      })
      expect(res.status).toBe(201)
      const reverted = await res.json()
      expect(reverted.version).toBe(3)
      expect(reverted.graphHash).toBe(v1.graphHash)
    })
  })
})
