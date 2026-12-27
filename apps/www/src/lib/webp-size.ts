/**
 * The pixel size of a WebP file in `public/`, read from its header at build time, so a guide can
 * tell a wide screenshot from a small one without an image library.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface Size {
  width: number
  height: number
}

// The build runs in apps/www; a path from this module's URL would point into the build output.
const PUBLIC_DIR = join(process.cwd(), 'public')

/** The size of `/guides/x.webp` (a site path), or null when it isn't a WebP the header names. */
export function webpSize(sitePath: string): Size | null {
  let bytes: Buffer
  try {
    bytes = readFileSync(join(PUBLIC_DIR, sitePath))
  } catch {
    return null
  }
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP')
    return null
  const chunk = bytes.toString('ascii', 12, 16)
  if (chunk === 'VP8 ') {
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff }
  }
  if (chunk === 'VP8L') {
    const bits = bytes.readUInt32LE(21)
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
  }
  if (chunk === 'VP8X') {
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 }
  }
  return null
}
