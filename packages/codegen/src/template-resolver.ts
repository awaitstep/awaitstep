import type { ConfigSchema, RuntimeHints } from '@awaitstep/ir'

export interface TemplateResolver {
  getTemplate(nodeType: string, provider?: string): string | undefined
  /**
   * The node's `node.json` runtime hints (default retries and timeout), when
   * the resolver knows its definition. Without it, a durable template node
   * runs with the runtime's own defaults.
   */
  getRuntime?(nodeType: string): RuntimeHints | undefined
  /**
   * The node's `node.json` settings, when the resolver knows its definition:
   * codegen hands only the fields that show to the template. Without it a
   * resolver cannot tell a hidden field, so every stored field is handed over
   * (the app's own resolvers all provide it).
   */
  getConfigSchema?(nodeType: string): ConfigSchema | undefined
}
