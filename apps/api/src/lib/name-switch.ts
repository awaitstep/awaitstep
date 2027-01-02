import { olderNamesLeftIn, toLowercaseNames } from '@awaitstep/codegen'
import type {
  ArtifactIR,
  NameSwitchChanges,
  NameSwitchOffer,
  NameSwitchReview,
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

/** Whether to make the offer, from the one read the page makes. */
export function nameSwitchOffer(
  read: NameSwitchRead | null,
  kind: 'workflow' | 'script' | undefined,
): NameSwitchOffer {
  const change = read ? nameSwitchOf(read.ir, kind, []) : null
  const first = change?.renamed[0]
  return {
    example: first ? { from: first.from, to: first.to } : null,
    older: change !== null,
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
  return {
    renamed: change.renamed,
    review: change.review,
    // A latest version that never went out is saved over; one that did is followed by the next.
    savesAs: read.everDeployed ? read.version + 1 : read.version,
    graphHash: graphHash(read.ir),
  }
}
