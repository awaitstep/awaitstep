import type { WorkflowProvider } from '@awaitstep/codegen'

/** A workflow's stored settings on one account, else the provider's defaults. */
export function storedDeployConfig(
  provider: WorkflowProvider,
  kind: 'workflow' | 'script',
  stored: string | null,
): { config: Record<string, unknown>; defaults: Record<string, unknown> } {
  const defaults = provider.getDefaultDeploymentConfig(kind) as Record<string, unknown>
  if (!stored) return { config: defaults, defaults }
  const raw = JSON.parse(stored) as Record<string, unknown>
  delete raw.triggerCode
  const parsed = provider.deploymentConfigSchema.safeParse(raw)
  return { config: parsed.success ? (parsed.data as Record<string, unknown>) : defaults, defaults }
}
