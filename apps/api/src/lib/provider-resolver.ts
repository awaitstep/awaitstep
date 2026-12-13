import type { TemplateResolver, WorkflowProvider } from '@awaitstep/codegen'
import type { DeployLogging } from '@awaitstep/ir'
import { createProvider, hasProvider, providerIds } from './provider-registry.js'
import type { WranglerDeployer } from '@awaitstep/provider-cloudflare'

export { providerRunsAs, validateNodesForProvider } from './provider-registry.js'

/**
 * Kept as the one provider the host currently knows. A production migration
 * should resolve from the connection/workflow, never from a default; the
 * registry is already the shape that change needs.
 */
const DEFAULT_PROVIDER = 'cloudflare'

export interface ResolveProviderOptions {
  templateResolver?: TemplateResolver
  deployer?: WranglerDeployer
  /** What a deployed Worker records unless its own settings say (self-host's instance default). */
  deployLogging?: DeployLogging | null
}

export function resolveProvider(
  provider?: string,
  options?: ResolveProviderOptions,
): WorkflowProvider {
  const name = provider ?? DEFAULT_PROVIDER
  if (!hasProvider(name)) {
    throw new Error(`Unsupported provider: ${name} (known: ${providerIds().join(', ')})`)
  }
  return createProvider(name, {
    ...(options?.templateResolver && { templateResolver: options.templateResolver }),
    ...(options?.deployer && { deployer: options.deployer }),
    ...(options?.deployLogging && { deployLogging: options.deployLogging }),
  })
}

/**
 * Resolves a provider with what the install says a deployed Worker records.
 * Self-host lets an instance owner choose it; without one, the provider's own
 * built-in default applies.
 */
export async function resolveProviderForInstall(
  provider: string | undefined,
  policy: { deployLogging(): Promise<DeployLogging | null> },
  options?: Omit<ResolveProviderOptions, 'deployLogging'>,
): Promise<WorkflowProvider> {
  return resolveProvider(provider, { ...options, deployLogging: await policy.deployLogging() })
}
