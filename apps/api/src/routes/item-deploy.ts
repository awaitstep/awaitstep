import { Hono } from 'hono'
import { z } from 'zod'
import type { ItemDeploySettings } from '@awaitstep/codegen'
import { PROJECT_HANDLERS_DIR, hasHandlerModules, projectHandlerModules } from '@awaitstep/ir'
import { callTargetInputsOf } from '../lib/call-inputs.js'
import type {
  ItemBindings,
  ItemCallInputs,
  ItemCallOption,
  ItemCallPicked,
  ItemCallTarget,
  ItemDeploy,
  ItemDeployAccounts,
  ItemDeployInFlight,
  ItemEnvVars,
  ItemPlace,
  ItemProfileBinding,
  ItemRunTarget,
  ItemTestStart,
} from '@awaitstep/ir'
import { savedTestDatabaseNeeds, testStartBlock } from '../lib/test-databases.js'
import { deployConnections } from '../lib/connection-fields.js'
import { canCall } from '../lib/live-deployments.js'
import { resolveProvider, resolveProviderForInstall } from '../lib/provider-resolver.js'
import { deployPreview } from '../lib/deploy-preview.js'
import { deployedSettings, shownSettings, storedDeployConfig } from '../lib/stored-deploy-config.js'
import { bindingProfiles } from '../lib/provider-registry.js'
import { zValidator } from '../lib/validation.js'
import { declaredEnvVars, maskedWorkflowEnvVars } from '../lib/workflow-records.js'
import type { AppEnv } from '../types.js'

// What an item's Deploy page, its breadcrumb and its editor's dialogs read,
// one route per section. Session only, like the rest of the item's page
// (`item-page.ts`): no access key is mapped here.

export const itemDeploy = new Hono<AppEnv>()

const optionalId = z.string().max(128).optional()

itemDeploy.get('/:workflowId/page/place', async (c) => {
  // The access check read the row: nothing is read again for it.
  const { id, name, kind, workspaceId } = c.get('workflow')!
  const place: ItemPlace = { id, name, kind, workspaceId }
  return c.json(place)
})

itemDeploy.get(
  '/:workflowId/page/deploy',
  zValidator('query', z.object({ version: optionalId })),
  async (c) => {
    const { version } = c.req.valid('query')
    const deploy: ItemDeploy | null = await c
      .get('db')
      .getItemDeploy(c.get('workflow')!.id, version || null)
    return deploy ? c.json(deploy) : c.json({ error: 'Not found' }, 404)
  },
)

itemDeploy.get('/:workflowId/page/deploy/accounts', async (c) => {
  const workflow = c.get('workflow')!
  const rows = await c.get('db').listDeployTargets(workflow.projectId, workflow.workspaceId)
  const { connections, defaultId } = deployConnections(rows, [])
  const accounts: ItemDeployAccounts = { connections, defaultId }
  return c.json(accounts)
})

// A running deploy changes while the page's other reads stay still, so it is
// its own section (CLAUDE.md, "Page Data"). The running row is read in one
// statement, its account scoped to the workflow's organization in the join.
itemDeploy.get('/:workflowId/page/deploy/in-flight', async (c) => {
  const row = await c.get('db').readDeploymentInFlight(c.get('workflow')!.id)
  const inFlight: ItemDeployInFlight | null = row
  return c.json(inFlight)
})

itemDeploy.get(
  '/:workflowId/page/deploy/settings',
  zValidator('query', z.object({ account: optionalId })),
  async (c) => {
    const workflow = c.get('workflow')!
    const { account } = c.req.valid('query')
    const row = await c.get('db').getItemDeployAccount(workflow.id, { asked: account || null })
    // No account chosen: there is nothing to set until one is picked.
    if (!row) return c.json(null)
    const provider = await resolveProviderForInstall(row.provider, c.get('policy'))
    const { config, defaults } = storedDeployConfig(provider, workflow.kind, row.config, row.legacy)
    const uiSchema = provider.deploymentConfigUiSchema
    const live = deployedSettings(provider, row.liveConfig)
    // The page shows, compares and sends only its form's settings; the rest
    // (bindings, queue consumers) stay on the server as saved.
    const settings: ItemDeploySettings = {
      accountId: row.accountId,
      config: shownSettings(config, uiSchema),
      defaults: shownSettings(defaults, uiSchema),
      live: live && shownSettings(live, uiSchema),
      previewFilename: provider.buildDeploymentConfigPreview(config).filename,
      uiSchema,
    }
    return c.json(settings)
  },
)

// The settings card's file preview, asked for once it is opened: the page's
// own read, backed by the same code as the public deploy-config preview.
itemDeploy.post(
  '/:workflowId/page/deploy/preview',
  zValidator(
    'json',
    z.object({
      account: z.string().min(1).max(128),
      config: z.record(z.string(), z.unknown()),
      versionId: optionalId,
    }),
  ),
  async (c) => {
    const body = c.req.valid('json')
    const answer = await deployPreview({
      db: c.get('db'),
      workflow: c.get('workflow')!,
      organizationId: c.get('organizationId'),
      projectId: c.get('projectId'),
      connectionId: body.account,
      config: body.config,
      ...(body.versionId && { versionId: body.versionId }),
      deployLogging: c.get('policy').deployLogging(),
    })
    return c.json(answer.body, answer.status)
  },
)

itemDeploy.get('/:workflowId/page/run-targets', async (c) => {
  const rows = await c.get('db').listItemRunTargets(c.get('workflow')!.id)
  const targets: ItemRunTarget[] = rows.map(({ accountId, account, version }) => ({
    accountId,
    account,
    version,
  }))
  return c.json(targets)
})

itemDeploy.get('/:workflowId/page/call-targets', async (c) => {
  const rows = await c.get('db').listItemRunTargets(c.get('workflow')!.id)
  // The worker's URL stays here: the page learns only whether it can be called.
  const targets: ItemCallTarget[] = rows.map(({ accountId, account, version, ...at }) => ({
    accountId,
    account,
    version,
    callable: canCall(at.provider, at.serviceUrl),
  }))
  return c.json(targets)
})

const callKind = z.enum(['workflow', 'script'])

function callOptionOf(row: ItemCallOption): ItemCallOption {
  const { id, name, sharedFrom, workspaceSlug, liveOn } = row
  return { id, name, sharedFrom, workspaceSlug, liveOn }
}

function callPickedOf(row: ItemCallOption): ItemCallPicked {
  const { id, name, workspaceSlug, liveOn } = row
  return { id, name, workspaceSlug, liveOn }
}

// A call node's picker, read when it opens: what the item may call, of the kind its node calls.
itemDeploy.get(
  '/:workflowId/page/call-options',
  zValidator('query', z.object({ kind: callKind })),
  async (c) => {
    const rows = await c
      .get('db')
      .listCallOptions(c.get('workflow')!.id, c.get('organizationId'), c.req.valid('query').kind)
    return c.json(rows.map(callOptionOf))
  },
)

// The target a call node picked, for its closed picker and summary line: null once it is gone or out of reach.
itemDeploy.get(
  '/:workflowId/page/call-picked',
  zValidator('query', z.object({ kind: callKind, id: z.string().min(1).max(128) })),
  async (c) => {
    const { kind, id } = c.req.valid('query')
    const row = await c
      .get('db')
      .getCallOption(c.get('workflow')!.id, c.get('organizationId'), kind, id)
    return c.json(row ? callPickedOf(row) : null)
  },
)

// A call node's inputs form, read when a target is picked: what its current version takes. Null once
// the target is gone, out of reach, or of the other kind than its node calls.
itemDeploy.get(
  '/:workflowId/page/call-inputs',
  zValidator('query', z.object({ kind: callKind, target: z.string().min(1).max(128) })),
  async (c) => {
    const { kind, target } = c.req.valid('query')
    const [row] = await c
      .get('db')
      .listCallTargetInputs(c.get('workflow')!.id, c.get('organizationId'), [target], kind)
    const body: ItemCallInputs | null = row ? { inputs: callTargetInputsOf(row) } : null
    return c.json(body)
  },
)

itemDeploy.get('/:workflowId/page/bindings', async (c) => {
  const workflow = c.get('workflow')!
  const db = c.get('db')
  // The handler modules are read by their file names alone, the folder picked in SQL.
  const testDatabases = c.get('testSessionRunner')?.testDatabases
  const [row, handlerPaths, withTestDatabase, needs] = await Promise.all([
    db.getItemDeployAccount(workflow.id, { any: true }),
    db.listWorkflowFilePathsUnder(workflow.id, PROJECT_HANDLERS_DIR),
    testDatabases ? db.listTestDatabaseNames(workflow.id) : [],
    testDatabases ? savedTestDatabaseNeeds(db, testDatabases, workflow) : null,
  ])
  const handlers = projectHandlerModules(handlerPaths)
  const stored = row
    ? storedDeployConfig(resolveProvider(row.provider), workflow.kind, row.config, row.legacy)
        .config.bindings
    : undefined
  const bindings: ItemBindings = {
    account: row ? { id: row.accountId, name: row.account } : null,
    resources: (stored as Record<string, unknown> | undefined) ?? {},
    consumedQueues: handlers.queues.map((queue) => queue.queue),
    handlerModules: hasHandlerModules(handlers),
    testDatabases: testDatabases
      ? {
          kinds: [...testDatabases.kinds],
          set: withTestDatabase,
          elsewhere: needs?.elsewhere ?? [],
        }
      : null,
  }
  return c.json(bindings)
})

// Why Test is off, for the canvas and Code: read again whenever something is saved.
itemDeploy.get('/:workflowId/page/test-start', async (c) => {
  const runner = c.get('testSessionRunner')
  const start: ItemTestStart = {
    blocked: runner ? await testStartBlock(c.get('db'), runner, c.get('workflow')!) : null,
  }
  return c.json(start)
})

// The Bindings panel's list and count: what each provider's own bindings file declares, read and parsed
// here. None when there is no such file, which is the usual case and no error.
itemDeploy.get('/:workflowId/page/profile-bindings', async (c) => {
  const profiles = bindingProfiles()
  const files = await c.get('db').listWorkflowFileSources(
    c.get('workflow')!.id,
    profiles.map((profile) => profile.path),
  )
  const sources = new Map(files.map((file) => [file.path, file.source]))
  const bindings: ItemProfileBinding[] = profiles.flatMap((profile) => {
    const source = sources.get(profile.path)
    return source === undefined ? [] : profile.bindings(source)
  })
  return c.json(bindings)
})

itemDeploy.get('/:workflowId/page/env-vars', async (c) => {
  const row = await c.get('db').getItemEnvVars(c.get('workflow')!.id)
  if (!row) return c.json({ error: 'Not found' }, 404)
  const envVars: ItemEnvVars = {
    envVars: maskedWorkflowEnvVars(row.envVars),
    declared: declaredEnvVars(row.ir),
  }
  return c.json(envVars)
})
