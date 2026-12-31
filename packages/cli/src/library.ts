import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  CUSTOM_NODE_TYPE_PREFIX,
  LIBRARY_BUNDLE_DIR,
  isLibraryBundlePath,
  libraryImportSlugs,
} from '@awaitstep/ir'
import { InstanceError, type Instance } from './instance.js'
import { CUSTOM_ITEM_ID, keepCustomNode } from './nodes.js'
import { fileIn, readWorkflowDir } from './workflow-dir.js'

/**
 * What a workflow uses from its organization's Library, brought beside it so
 * the files read and check offline: the modules its code imports, and the
 * custom nodes on its canvas. They are the instance's, at the version a deploy
 * would use: copies to read, never sent back by a push.
 *
 *   <workflow>/modules/<slug>/…        the modules, as a deploy lays them out
 *   .awaitstep/custom/<item id>.json   the custom nodes (not committed)
 */

export interface BroughtLibrary {
  /** `slug@version` of each module now in the folder. */
  modules: string[]
  /** The name and version of each custom node kept. */
  nodes: string[]
  /** What the instance said it couldn't bring, or why nothing was asked. */
  notes: string[]
}

/** The Library item ids of the custom nodes a graph places, sorted. */
export function customNodeItems(nodes: readonly { type: string }[]): string[] {
  const ids = new Set<string>()
  for (const node of nodes) {
    if (typeof node.type !== 'string' || !node.type.startsWith(CUSTOM_NODE_TYPE_PREFIX)) continue
    const id = node.type.slice(CUSTOM_NODE_TYPE_PREFIX.length)
    if (CUSTOM_ITEM_ID.test(id)) ids.add(id)
  }
  return [...ids].sort()
}

/**
 * Brings what one pulled workflow uses from the Library. The folder's
 * `modules/` becomes exactly what the instance sent (emptied when the code
 * imports none). A sign-in that may not read the Library gets a note, and the
 * workflow itself is untouched either way.
 */
export async function bringLibrary(
  anyProject: Instance,
  dir: string,
  configDir: string,
): Promise<BroughtLibrary> {
  const { files, base, texts } = await readWorkflowDir(dir)
  const instance = anyProject.within(base.projectId)
  const brought: BroughtLibrary = { modules: [], nodes: [], notes: [] }
  const refused = (error: unknown, what: string) => {
    if (!(error instanceof InstanceError) || (error.status !== 403 && error.status !== 404)) {
      throw error
    }
    brought.notes.push(
      error.status === 403
        ? `this sign-in can’t read the Library, so ${what} weren’t copied`
        : `${what} couldn’t be read: ${error.message}`,
    )
  }

  const slugs = libraryImportSlugs(Object.values(texts))
  const folder = await fileIn(dir, LIBRARY_BUNDLE_DIR)
  if (slugs.length === 0) {
    await rm(folder, { recursive: true, force: true })
  } else {
    try {
      const answer = await instance.libraryModules(base.workflowId, slugs)
      const targets: [string, string][] = []
      for (const file of answer.files) {
        // Only the modules' own folder is written, whatever a path says.
        if (!isLibraryBundlePath(file.path) || !file.path.startsWith(`${LIBRARY_BUNDLE_DIR}/`)) {
          continue
        }
        targets.push([await fileIn(dir, file.path), file.source])
      }
      await rm(folder, { recursive: true, force: true })
      for (const [path, source] of targets) {
        await mkdir(dirname(path), { recursive: true })
        await writeFile(path, source)
      }
      brought.modules = answer.modules.map((module) => `${module.slug}@${module.version}`).sort()
      for (const diagnostic of answer.diagnostics) brought.notes.push(diagnostic.message)
    } catch (error) {
      refused(error, 'the modules its code imports')
    }
  }

  const items = customNodeItems(files.graph.nodes)
  if (items.length > 0) {
    try {
      const nodes = await instance.customNodes(base.workflowId, items)
      for (const node of nodes) {
        if (!items.includes(node.itemId)) continue
        await keepCustomNode(configDir, node.itemId, {
          version: node.version,
          definition: node.definition,
          template: node.template,
        })
        brought.nodes.push(`${node.definition.name} ${node.version}`)
      }
      const got = new Set(nodes.map((node) => node.itemId))
      const lacking = items.filter((id) => !got.has(id))
      if (lacking.length > 0) {
        brought.notes.push(
          `${lacking.length === 1 ? 'a custom node' : `${lacking.length} custom nodes`} on its canvas ${lacking.length === 1 ? 'isn’t published, or this sign-in can’t read it' : 'aren’t published, or this sign-in can’t read them'}`,
        )
      }
    } catch (error) {
      refused(error, 'the custom nodes on its canvas')
    }
  }
  return brought
}
