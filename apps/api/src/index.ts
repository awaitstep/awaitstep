export { createApp } from './app.js'
export type { AppDeps, App } from './app.js'
export { createAuth } from './auth/config.js'
export type { Auth, AuthOptions, AuthRateLimitStorage } from './auth/config.js'
// Where local dev runs, for an entry that keeps it in another process (`AppDeps.localDevHost`).
export { createInProcessLocalDevHost } from './lib/local-dev-host.js'
export type {
  LocalDevAnswer,
  LocalDevHost,
  LocalDevOwner,
  LocalDevStartInput,
  LocalDevStartResult,
} from './lib/local-dev-host.js'
export { createLogger } from './lib/logger.js'
export { errorForLog } from './lib/log-error.js'
export type { Logger } from './lib/logger.js'
export { buildNodeRegistry, createMergedNodeRegistry } from './lib/node-registry.js'
export type { AppNodeRegistry, ExtensionNode, RegistryFile } from './lib/node-registry.js'
export type { AppEnv, AppExtension, ExtensionHooks, ExtensionsPackage } from './types.js'
export { makeFirstPlace, type FirstPlaceRequest, type MakeFirstPlace } from './lib/first-place.js'
export type { SignInChallenge } from './lib/sign-in-challenge.js'
export type { ProviderFactory, ProviderFactoryOptions } from './lib/provider-registry.js'
// The core's scope and role gates, for an extension's routes to compose:
// extension routes get authentication only, and name their own scope.
export { requireSessionAuth } from './middleware/auth.js'
export { requireOrganization, requireProject, requireWorkspace } from './middleware/project.js'
export { requireOrgCan, requireProjectCan, requireWorkspaceCan } from './middleware/access.js'
// What a deploy would resolve a workflow's variables to right now, for an
// extension that compares it with what is deployed.
export { placeOf, resolveWorkflowEnvVars, type WorkflowPlace } from './lib/env-resolve.js'
// The Workers entry's factory (`buildWorkerDeps`, `createWorker`) is the
// `@awaitstep/api/worker` export, not this barrel: it pulls in the Sandbox
// and D1 bindings, which this Node build must not bundle.
// The Assistant's words, for an edition whose own (`ExtensionsPackage.assistant`)
// differ in a few lines.
export {
  ASSISTANT_INSTRUCTION_PARTS,
  assistantInstructions,
  type AssistantInstructionParts,
} from './assistant/instructions.js'
export type { AssistantLimits, AssistantOptions } from './assistant/runtime.js'
// The MCP endpoint's tools and words, for a deployment that offers its own
// set (`AppDeps.mcp.tools` / `instructions`) built from these.
export { MCP_TOOLS } from './mcp/tools/index.js'
export { SERVER_INSTRUCTIONS } from './mcp/server.js'
export {
  defineTool,
  toolAnnotations,
  apiPath,
  apiResult,
  jsonResult,
  placeInput,
  idInput,
  type McpTool,
  type ToolContext,
  type ToolEffect,
} from './mcp/tools/tool.js'
