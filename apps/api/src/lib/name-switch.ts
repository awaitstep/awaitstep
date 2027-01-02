import {
  generatedCodeProblems,
  normalizeStepModules,
  olderNamesLeftIn,
  stepModuleProblems,
  toLowercaseNames,
} from '@awaitstep/codegen'
import type {
  ArtifactIR,
  NameSwitchChanges,
  NameSwitchOffer,
  NameSwitchReview,
  ValidationError,
} from '@awaitstep/ir'
import type { NameSwitchRead, WorkflowFile } from '@awaitstep/db'
import { graphHash } from './graph-hash.js'
import { withItemKind } from './kind-lock.js'
import { storedDocument } from './version-save.js'

/** A stored document with lowercase names, and what that changed. */
export interface NameSwitch {
  document: ArtifactIR
  renamed: NameSwitchChanges['renamed']
  review: NameSwitchReview[]
}

/**
 * The stored document moved to lowercase names in code, with what to read
 * afterwards: the nodes the rewrite was not sure of, and each project file
 * that still holds an older name, which the rewrite never touches. Null for
 * a row that is no document, or one that has lowercase names already.
 */
export function nameSwitchOf(
  irText: string,
  kind: 'workflow' | 'script' | undefined,
  files: readonly Pick<WorkflowFile, 'path' | 'source'>[],
): NameSwitch | null {
  const stored = withItemKind(storedDocument(irText), kind)
  if (!stored || !Array.isArray(stored.nodes) || stored.nameStyle === 'lowercase') return null
  const result = toLowercaseNames(stored)
  const nameOf = new Map(stored.nodes.map((node) => [node.id, node.name]))
  const review: NameSwitchReview[] = result.unsure.map((one) => ({
    nodeId: one.nodeId,
    name: nameOf.get(one.nodeId) ?? one.nodeId,
    message: one.message,
  }))
  for (const file of files) {
    const message = olderNamesLeftIn(file.source, result.renamed)
    if (message) review.push({ nodeId: null, name: file.path, message })
  }
  return { document: result.document, renamed: result.renamed, review }
}

/** The switched document as a save stores it, and why a save would refuse it. */
export function switchedForSave(document: ArtifactIR): {
  ir: ArtifactIR
  problems: ValidationError[]
} {
  const ir = normalizeStepModules(document)
  return { ir, problems: [...stepModuleProblems(ir), ...generatedCodeProblems(ir)] }
}

/** Whether to make the offer, from the one read the page makes. */
export function nameSwitchOffer(
  read: NameSwitchRead | null,
  kind: 'workflow' | 'script' | undefined,
): NameSwitchOffer {
  const change = read ? nameSwitchOf(read.ir, kind, []) : null
  const first = change?.renamed[0]
  return {
    example: first ? { from: first.from, to: first.to } : null,
    kept: read?.kept ?? false,
  }
}

/** What the dialog lists before anyone agrees; null when there is nothing to switch. */
export function nameSwitchChanges(
  read: NameSwitchRead | null,
  kind: 'workflow' | 'script' | undefined,
  files: readonly Pick<WorkflowFile, 'path' | 'source'>[],
): NameSwitchChanges | null {
  const change = read ? nameSwitchOf(read.ir, kind, files) : null
  if (!read || !change) return null
  const nameOf = new Map(change.document.nodes.map((node) => [node.id, node.name]))
  const fixFirst = switchedForSave(change.document).problems.map(
    ({ nodeId, message }): NameSwitchReview => ({
      nodeId: nodeId ?? null,
      name: (nodeId && nameOf.get(nodeId)) || change.document.metadata.name,
      message,
    }),
  )
  // A node to fix first is looked at then, and the list is made again after it.
  const fixing = new Set(fixFirst.map((one) => one.nodeId))
  return {
    renamed: change.renamed,
    fixFirst,
    review: change.review.filter((one) => one.nodeId === null || !fixing.has(one.nodeId)),
    // Always the next version: the one before keeps its older names, to go back to.
    savesAs: read.version + 1,
    graphHash: graphHash(read.ir),
  }
}
