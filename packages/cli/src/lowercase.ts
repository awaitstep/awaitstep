import { writeFile } from 'node:fs/promises'
import { toLowercaseNames, type RenamedInCode } from '@awaitstep/codegen'
import { toLocalFiles } from '@awaitstep/ir'
import { localWorkflows } from './commands.js'
import { documentOf } from './sync.js'
import { fileIn, folderTexts, namesIn, readWorkflowDir, refuseLinks } from './workflow-dir.js'
import { WORKFLOW_MODULE } from './workflow-file.js'

/** What moving one workflow folder to lowercase names did. */
export interface LowercaseLine {
  dir: string
  /** The nodes whose name in code changed. */
  renamed: RenamedInCode[]
  /** Places to read before trusting the result: the node's name and what to look at. */
  unsure: { name: string; message: string }[]
  /** The files written, by their path in the folder. */
  written: string[]
  /** The workflow had lowercase names already: nothing was written. */
  already?: boolean
  /** Why the folder was left as it is. */
  problem?: string
}

const why = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Moves the workflows in `only` (a workflow's folder, or one that holds
 * several) to lowercase names in code, in the files alone: a push sends the
 * result like any other edit. A folder whose files make no workflow is left
 * as it is.
 */
export async function lowercaseAll(root: string, only: string): Promise<LowercaseLine[]> {
  const inside = (await localWorkflows(only)).map((local) => local.dir)
  if (inside.length === 0) {
    return [
      {
        dir: only,
        renamed: [],
        unsure: [],
        written: [],
        problem: 'No pulled workflow in this folder.',
      },
    ]
  }
  const lines: LowercaseLine[] = []
  for (const dir of inside.includes(only) ? [only] : inside) {
    const line: LowercaseLine = { dir, renamed: [], unsure: [], written: [] }
    lines.push(line)
    try {
      await refuseLinks(root, dir)
      const folder = await readWorkflowDir(dir)
      const read = documentOf(folder.files, folder.texts)
      if (!read.ok) {
        line.problem = read.errors[0]?.message ?? 'Its files make no workflow.'
        continue
      }
      if (read.value.nameStyle === 'lowercase') {
        line.already = true
        continue
      }
      const result = toLowercaseNames(read.value)
      const nameOf = new Map(result.document.nodes.map((node) => [node.id, node.name]))
      line.renamed = result.renamed
      line.unsure = result.unsure.map((one) => ({
        name: nameOf.get(one.nodeId) ?? one.nodeId,
        message: one.message,
      }))
      const texts = folderTexts(
        toLocalFiles(result.document, { inlineHelpers: WORKFLOW_MODULE }),
        await namesIn(dir),
      )
      for (const [path, text] of Object.entries(texts)) {
        if (folder.texts[path] === text) continue
        await writeFile(await fileIn(dir, path), text)
        line.written.push(path)
      }
    } catch (error) {
      line.problem = why(error)
    }
  }
  return lines
}
