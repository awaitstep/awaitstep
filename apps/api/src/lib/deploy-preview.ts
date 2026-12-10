import type { DeploymentConfigPreview } from '@awaitstep/codegen'
import type { DatabaseAdapter, WorkflowScope } from '@awaitstep/db'
import type { DeployLogging } from '@awaitstep/ir'
import { CONNECTION_NOT_SERVING } from './deploy-prepare.js'
import { resolveProvider } from './provider-resolver.js'
import { triggerSchedulesFromIr } from './schedule-config.js'
import { previewDeploymentConfig } from './stored-deploy-config.js'

export type DeployPreviewAnswer =
  { status: 200; body: DeploymentConfigPreview } | { status: 403 | 404; body: { error: string } }

/**
 * The provider's config file a deploy to the account would write: the
 * settings sent laid over the account's, on the defaults, with the Trigger
 * node schedules of the version asked for (else the current one), resolved
 * as the deploy resolves them. Settings the provider's schema refuses are
 * left out, as their defaults: the page previews them while they are typed. One
 * read of the account and one of the version, made together; no credentials.
 */
export async function deployPreview(input: {
  db: DatabaseAdapter
  workflow: WorkflowScope
  organizationId: string
  projectId: string
  connectionId: string
  config: Record<string, unknown>
  versionId?: string
  /** The install's logging default, in flight: read beside the rest. */
  deployLogging: Promise<DeployLogging | null>
}): Promise<DeployPreviewAnswer> {
  const { db, workflow } = input
  const versionRef = input.versionId ?? workflow.currentVersionId
  const [found, version, deployLogging] = await Promise.all([
    db.getDeployConfigFor(input.connectionId, input.organizationId, input.projectId, workflow.id),
    versionRef ? db.getWorkflowVersion(workflow.id, versionRef) : null,
    input.deployLogging,
  ])
  if (!found) return { status: 404, body: { error: 'Connection not found' } }
  if (!found.covered) return { status: 403, body: { error: CONNECTION_NOT_SERVING } }

  const provider = resolveProvider(found.provider, {
    ...(deployLogging && { deployLogging }),
  })
  const config = previewDeploymentConfig({
    provider,
    kind: workflow.kind,
    stored: found.config,
    legacy: found.legacy,
    override: input.config,
    schedules: triggerSchedulesFromIr(version?.ir),
  })
  return { status: 200, body: provider.buildDeploymentConfigPreview(config) }
}
