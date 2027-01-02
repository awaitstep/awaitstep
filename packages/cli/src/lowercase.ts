import { access, constants, writeFile } from 'node:fs/promises'
import { isAbsolute, relative } from 'node:path'
import { toLowercaseNames, type RenamedInCode } from '@awaitstep/codegen'
import { toLocalFiles } from '@awaitstep/ir'
import { localWorkflows } from './commands.js'
import { documentOf } from './sync.js'
import {
  fileIn,
  folderTexts,
  namesIn,
  readWorkflowDir,
  refuseLinks,
  unkeepable,
} from './workflow-dir.js'
import { WORKFLOW_FILE, WORKFLOW_MODULE } from './workflow-file.js'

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
        problem: 'No workflow in this folder',
      },
    ]
  }
  const lines: LowercaseLine[] = []
  for (const dir of inside.includes(only) ? [only] : inside) {
    const line: LowercaseLine = { dir, renamed: [], unsure: [], written: [] }
    lines.push(line)
    try {
      const away = relative(root, dir)
      if (away.startsWith('..') || isAbsolute(away)) {
        line.problem = 'This folder isn’t inside the folder that holds your workflows'
        continue
      }
      await refuseLinks(root, dir)
      const folder = await readWorkflowDir(dir)
      const read = documentOf(folder.files, folder.texts)
      if (!read.ok) {
        line.problem = read.errors[0]?.message ?? 'These files aren’t a valid workflow'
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
      // Only what the change itself alters is written: the workflow's file and
      // the code of its steps. Every other file in the folder stays untouched.
      const kept = await namesIn(dir)
      const render = (document: typeof read.value) =>
        folderTexts(toLocalFiles(document, { inlineHelpers: WORKFLOW_MODULE }), kept)
      const was = render(read.value)
      const now = render(result.document)
      const own = new Set([WORKFLOW_FILE, ...Object.values(kept.code ?? {})])
      const changed = Object.keys(now)
        .filter((path) => now[path] !== was[path] && folder.texts[path] !== now[path])
        // The workflow's file last: it says which names the folder has.
        .sort((a, b) => Number(a === WORKFLOW_FILE) - Number(b === WORKFLOW_FILE))
      const files = new Map<string, string>()
      for (const path of changed) {
        const refused = unkeepable(path)
        if (refused) throw new Error(`${path} ${refused}`)
        const file = await fileIn(dir, path)
        const there = await access(file).then(
          () => true,
          () => false,
        )
        if (there && !own.has(path)) {
          throw new Error(
            `${path} already exists, but this workflow doesn’t use it. Rename or move that file, then try again`,
          )
        }
        if (there) await access(file, constants.W_OK)
        files.set(path, file)
      }
      for (const [path, file] of files) {
        await writeFile(file, now[path]!)
        line.written.push(path)
      }
    } catch (error) {
      line.problem = why(error)
    }
  }
  return lines
}
