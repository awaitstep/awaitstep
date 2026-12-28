import { readFile, rename, writeFile } from 'node:fs/promises'

/**
 * Writes a generated source file so that no other process reads it half written. A package's build
 * and type-check run at the same time and both generate, and a plain `writeFile` empties the file
 * first: `tsc` in one could read what the other had just emptied. An unchanged file is left alone,
 * and a changed one is written beside the target and moved over it.
 */
export async function writeGenerated(path, content) {
  if ((await readFile(path, 'utf8').catch(() => null)) === content) return
  const draft = `${path}.${process.pid}.tmp`
  await writeFile(draft, content, 'utf8')
  await rename(draft, path)
}
