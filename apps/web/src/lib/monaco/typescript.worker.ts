import { TypeScriptWorker, initialize } from 'monaco-editor/language/typescript/ts.worker'
import type { WorkerDiagnostic } from 'monaco-editor/language/typescript/ts.worker'
import { VALUE_CODE_OFFSET, VALUE_CODE_SUFFIX, objectValueSource } from './value-code'

/** Beside each value model that holds an object: the same text, read as a value. */
const READ_AS_VALUE = '.object.ts'

/**
 * Monaco's TypeScript worker, which also checks a field that holds one value
 * (`VALUE_CODE_SUFFIX`) as a value. Only the problems come from that reading;
 * hovers and suggestions work on the text as it is.
 */
class ValueAwareTypeScriptWorker extends TypeScriptWorker {
  override getScriptFileNames(): string[] {
    const names = super.getScriptFileNames()
    return [...names, ...names.map((name) => this.checkedAs(name)).filter((name) => name !== null)]
  }

  override getScriptVersion(fileName: string): string {
    return super.getScriptVersion(modelOf(fileName))
  }

  override _getScriptText(fileName: string): string | undefined {
    const model = modelOf(fileName)
    const text = super._getScriptText(model)
    if (model === fileName || text === undefined) return text
    return objectValueSource(text) ?? undefined
  }

  override getSyntacticDiagnostics(fileName: string) {
    return this.check(fileName, (name) => super.getSyntacticDiagnostics(name))
  }

  override getSemanticDiagnostics(fileName: string) {
    return this.check(fileName, (name) => super.getSemanticDiagnostics(name))
  }

  override getSuggestionDiagnostics(fileName: string) {
    return this.check(fileName, (name) => super.getSuggestionDiagnostics(name))
  }

  /** The name a value model's object is checked under; null when it is checked as it is. */
  private checkedAs(fileName: string): string | null {
    if (!fileName.endsWith(VALUE_CODE_SUFFIX)) return null
    const text = super._getScriptText(fileName)
    return text !== undefined && objectValueSource(text) !== null ? fileName + READ_AS_VALUE : null
  }

  private async check(
    fileName: string,
    find: (name: string) => Promise<WorkerDiagnostic[]>,
  ): Promise<WorkerDiagnostic[]> {
    const name = this.checkedAs(fileName)
    if (name === null) return find(fileName)
    const length = super._getScriptText(fileName)?.length ?? 0
    return (await find(name)).map((found) => inModel(found, name, fileName, length))
  }
}

function modelOf(fileName: string): string {
  return fileName.endsWith(VALUE_CODE_SUFFIX + READ_AS_VALUE)
    ? fileName.slice(0, -READ_AS_VALUE.length)
    : fileName
}

/** A problem found in the value reading, at its place in the editor's text. */
function inModel(
  found: WorkerDiagnostic,
  name: string,
  model: string,
  length: number,
): WorkerDiagnostic {
  const related = found.relatedInformation?.map((info) => inModel(info, name, model, length))
  const moved = related ? { ...found, relatedInformation: related } : found
  if (found.file?.fileName !== name) return moved
  const start = Math.max(0, Math.min((found.start ?? 0) - VALUE_CODE_OFFSET, length))
  return { ...moved, file: { fileName: model }, start }
}

self.onmessage = () => {
  initialize((ctx, createData) => new ValueAwareTypeScriptWorker(ctx, createData))
}
