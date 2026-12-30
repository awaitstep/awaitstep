/// <reference types="vite/client" />

// Resolved by `extensionsPlugin` (src/extensions/vite-plugin.ts).
declare module 'virtual:awaitstep/extensions' {
  // eslint-disable-next-line @typescript-eslint/consistent-type-imports -- an ambient module cannot `import` a relative path
  const extensions: readonly import('./extensions/types').WebExtension[]
  export default extensions
  /**
   * What `GET /api/instance` would answer, stated at build time by a package
   * whose instance is fixed: the dashboard then never asks. Absent (undefined)
   * means ask.
   */
  // eslint-disable-next-line @typescript-eslint/consistent-type-imports -- as above
  export const instanceInfo: import('./extensions/instance-features').StatedInstance | undefined
  /** Outside origins the package's pages load from, for the page policy. Absent means none. */
  // eslint-disable-next-line @typescript-eslint/consistent-type-imports -- as above
  export const contentSecurity: import('./extensions/types').ExtensionContentSecurity | undefined
}

/** Monaco ships its TypeScript worker without types: the part `typescript.worker.ts` extends. */
declare module 'monaco-editor/language/typescript/ts.worker' {
  export interface WorkerDiagnostic {
    code: number
    start?: number
    length?: number
    file?: { fileName: string }
    relatedInformation?: WorkerDiagnostic[]
  }
  export class TypeScriptWorker {
    constructor(ctx: unknown, createData: unknown)
    getScriptFileNames(): string[]
    getScriptVersion(fileName: string): string
    _getScriptText(fileName: string): string | undefined
    getSyntacticDiagnostics(fileName: string): Promise<WorkerDiagnostic[]>
    getSemanticDiagnostics(fileName: string): Promise<WorkerDiagnostic[]>
    getSuggestionDiagnostics(fileName: string): Promise<WorkerDiagnostic[]>
  }
  export function initialize(create: (ctx: unknown, createData: unknown) => TypeScriptWorker): void
}
