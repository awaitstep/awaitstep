import type { ArtifactIR, AssistantProposedDraft } from '@awaitstep/ir'
import type { SourceFile, WorkflowFull, WorkflowSource } from '../api-client'
import { stepSources, type StepSources } from '../ide/node-source'

/** Why nothing can be edited while Steppy's changes show over the workflow. */
export const DECIDE_TO_EDIT = 'To edit, keep or discard Steppy’s changes first.'
export const DECIDE_FIRST = 'Keep or discard Steppy’s changes first.'

/** Why nothing can be edited, and the view not switched, while Steppy tests the workflow. */
export const TESTING_REASON = 'Steppy is testing'

/** A proposed file has no saved text of its own: it is only ever shown. */
const PROPOSED_HASH = 'proposed'

/** The saved workflow with Steppy's changes laid over its graph, to look at only. */
export function layGraph(full: WorkflowFull, draft: AssistantProposedDraft): WorkflowFull {
  return full.version ? { ...full, version: { ...full.version, ir: draft.ir } } : full
}

/** Its files, with those Steppy would change, add or delete. */
export function layFiles(source: WorkflowSource, draft: AssistantProposedDraft): WorkflowSource {
  if (draft.files.length === 0) return source
  const files = new Map<string, SourceFile>(source.files.map((file) => [file.path, file]))
  for (const { path, source: text } of draft.files) {
    if (text === null) files.delete(path)
    else
      files.set(path, {
        role: 'source',
        ...files.get(path),
        path,
        source: text,
        hash: PROPOSED_HASH,
      })
  }
  return { ...source, files: [...files.values()] }
}

/** A file Steppy would change: what is saved now, and whether it is new. */
export interface ChangedFile {
  before: string
  change: 'New' | 'Changed'
}

/** The files with proposed changes, by path: a step's code under its step's file. */
export function textsBefore(
  { files, changes }: AssistantProposedDraft,
  laid: StepSources,
  main: ArtifactIR | null,
  stored: ReadonlyMap<string, SourceFile>,
): ReadonlyMap<string, ChangedFile> {
  const before = new Map<string, ChangedFile>()
  const saved = main ? stepSources(main, new Set(stored.keys())) : null
  for (const { kind, ref } of changes) {
    const step = kind === 'node' ? laid.byNode.get(ref) : undefined
    if (!step) continue
    const old = saved?.byNode.get(ref)
    if (old?.source === step.source) continue
    before.set(step.path, { before: old?.source ?? '', change: old ? 'Changed' : 'New' })
  }
  for (const { path, source } of files) {
    const old = stored.get(path)
    if (source === null || old?.source === source) continue
    before.set(path, { before: old?.source ?? '', change: old ? 'Changed' : 'New' })
  }
  return before
}
