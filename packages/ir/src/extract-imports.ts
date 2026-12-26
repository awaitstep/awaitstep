import { codeLines } from './text-lines.js'

/**
 * Splits `import` statements (single- or multi-line) from the rest of a code
 * block: a step's imports go to the top of its module, a trigger's to the
 * top of the generated Worker file. A line of text or of a comment that reads
 * like an import is none.
 */
export function extractImports(code: string): { imports: string[]; body: string } {
  if (!code.includes('import')) return { imports: [], body: code }
  const imports: string[] = []
  const bodyLines: string[] = []
  let pendingImport: string[] | null = null

  for (const { text: line, isCode } of codeLines(code)) {
    if (pendingImport) {
      pendingImport.push(line)
      if (/from\s+['"]/.test(line)) {
        imports.push(pendingImport.join('\n').trim())
        pendingImport = null
      }
    } else if (isCode && /^\s*import\s+/.test(line)) {
      // Complete on one line: `import x from "y"` or a side-effect
      // `import "./y";`. Only a truly open statement (multi-line named
      // imports) may consume following lines.
      if (/from\s+['"]/.test(line) || /^\s*import\s+['"][^'"]*['"];?\s*$/.test(line)) {
        imports.push(line.trim())
      } else {
        pendingImport = [line]
      }
    } else {
      bodyLines.push(line)
    }
  }

  if (pendingImport) {
    bodyLines.push(...pendingImport)
  }

  return { imports, body: bodyLines.join('\n') }
}
