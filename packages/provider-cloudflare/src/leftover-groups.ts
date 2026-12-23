import { execFile } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { removeWorkspace } from './process-groups.js'

const execFileAsync = promisify(execFile)

// The real path: macOS keeps it behind a link, and wrangler, given one path
// and running in the other, names files in its output by the way between them.
const TEMP_DIR = realpathSync(tmpdir())

/** Where test sessions keep their workspaces, one directory each. */
export const SESSIONS_DIR = join(TEMP_DIR, 'awaitstep-test-sessions')
export const LOCAL_DEV_DIR = join(TEMP_DIR, 'awaitstep-local-dev')

const LIST_TIMEOUT_MS = 5_000
const MAX_LIST_BYTES = 16 * 1024 * 1024

/**
 * What tells `wrangler dev` which workspace it runs. Its path is on the
 * command line, so a later run can tell this process from any other wrangler.
 */
export function workspaceArgs(dir: string): string[] {
  return ['--config', join(dir, 'wrangler.json')]
}

interface ProcessRow {
  pid: number
  parent: number
  group: number
  command: string
}

function readRows(listing: string): ProcessRow[] {
  return listing.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (!match) return []
    const [, pid, parent, group, command] = match
    return [{ pid: Number(pid), parent: Number(parent), group: Number(group), command: command! }]
  })
}

/** What takes over a process whose parent ended, where that is not process 1. */
const ADOPTERS = new Set(['systemd', 'init', 'tini', 'launchd'])

function isAdopter(command: string): boolean {
  return ADOPTERS.has(basename(command.split(' ')[0] ?? ''))
}

export interface LeftoverGroup {
  group: number
  workspace: string
}

/** The workspace of ours a `wrangler dev` command line runs, or null. */
function workspaceOf(command: string): string | null {
  const config = / dev --port \d+(?: --ip \S+)? --config (.+)\/wrangler\.json$/.exec(command.trim())
  const dir = config?.[1]
  if (dir === undefined) return null
  if (dir === LOCAL_DEV_DIR) return dir
  return dirname(dir) === SESSIONS_DIR && /^[\w-]+$/.test(basename(dir)) ? dir : null
}

/**
 * The process groups in a `ps` listing (pid, parent, group, command) that an
 * API left running: a `wrangler dev` started for a workspace of ours, leading
 * its own group, whose parent is gone. One with any other parent may belong
 * to another API on this machine, however that one was started, and is left
 * alone.
 */
export function leftoverGroups(listing: string): LeftoverGroup[] {
  const rows = readRows(listing)
  const byPid = new Map(rows.map((row) => [row.pid, row]))
  return rows.flatMap((row) => {
    if (row.pid <= 1 || row.pid !== row.group || row.parent === process.pid) return []
    const workspace = workspaceOf(row.command)
    if (workspace === null) return []
    const parent = byPid.get(row.parent)
    const orphan = row.parent <= 1 || parent === undefined || isAdopter(parent.command)
    return orphan ? [{ group: row.group, workspace }] : []
  })
}

/**
 * Kills the test sessions and local dev an API left running when it was
 * itself killed, and so could not end them, and removes their workspaces.
 * Where processes cannot be listed (the Docker image has no `ps`, and its
 * processes end with the container), it does nothing.
 */
export async function endLeftoverGroups(): Promise<void> {
  if (process.platform === 'win32') return
  let listing: string
  try {
    const { stdout } = await execFileAsync('ps', ['-axww', '-o', 'pid=,ppid=,pgid=,command='], {
      timeout: LIST_TIMEOUT_MS,
      maxBuffer: MAX_LIST_BYTES,
    })
    listing = stdout
  } catch {
    return
  }
  const left = leftoverGroups(listing)
  for (const { group } of left) {
    try {
      process.kill(-group, 'SIGKILL')
    } catch {
      // Ended since it was listed.
    }
  }
  await Promise.all(left.map(({ workspace }) => removeWorkspace(workspace)))
}
