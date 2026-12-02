import {
  LIBRARY_NODE_MANIFEST,
  customNodeType,
  validateCustomNodeManifest,
  type ItemCustomNode,
  type NodeDefinition,
} from '@awaitstep/ir'
import type { WorkflowCustomNode, WorkflowCustomNodeTemplate } from '@awaitstep/db'

/**
 * The icon as an `<img>` source, base64 so a large SVG is not inflated by
 * percent-encoding. Icons are checked as SVG documents on write and the
 * canvas only renders them through `<img>`, where an SVG runs no script.
 */
function iconUrl(svg: string): string {
  const bytes = new TextEncoder().encode(svg)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return `data:image/svg+xml;base64,${btoa(binary)}`
}

/** A version's manifest as the registry takes it, or null when it no longer parses. */
function parsedDefinition(manifest: string | null, version: string): NodeDefinition | null {
  if (!manifest) return null
  return validateCustomNodeManifest(manifest, version, LIBRARY_NODE_MANIFEST).definition
}

/**
 * One published node as the registry takes it: its latest `node.json` with
 * the defaults filled in, its id forced to `custom:<itemId>` (as the deploy's
 * registry layer forces it), and its icon. A version whose manifest no
 * longer parses is left out, so the palette never offers what a deploy refuses.
 */
export function customNodeEntry(node: WorkflowCustomNode): ItemCustomNode | null {
  const parsed = parsedDefinition(node.manifest, node.version)
  if (!parsed) return null
  // The manifest's own `icon` is never served: only the item's checked icon.svg.
  const { icon: _ignored, ...definition } = parsed
  return {
    itemId: node.itemId,
    owner: node.owner,
    version: node.version,
    definition: {
      ...definition,
      id: customNodeType(node.itemId),
      ...(node.icon && { icon: iconUrl(node.icon) }),
    },
  }
}

/** Templates by node type. The same rule as the entries: a version whose manifest no longer parses is left out. */
export function customNodeTemplates(
  rows: readonly WorkflowCustomNodeTemplate[],
): Record<string, { cloudflare: string }> {
  const templates: Record<string, { cloudflare: string }> = {}
  for (const row of rows) {
    if (row.template === null || !parsedDefinition(row.manifest, row.version)) continue
    templates[customNodeType(row.itemId)] = { cloudflare: row.template }
  }
  return templates
}
