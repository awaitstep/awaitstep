import { rmSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ChildProcess } from 'node:child_process'
import type { ProcessGroupWatcher } from '@awaitstep/codegen'
import { killTrackedGroups } from './deploy/run-to-end.js'

/** How long a group gets to exit by itself; a stuck `wrangler dev` never does. */
const END_GRACE_MS = 3_000
const END_POLL_MS = 50
/** After a kill, how long to wait for the system to clear the group away. */
const KILL_SETTLE_MS = 1_000
/** What in a workspace holds the workflow's variables and secrets. */
const VALUE_FILES = ['.dev.vars', 'wrangler.json']

/** The groups this process has running. */
const running = new Set<number>()
/** The workspaces on disk for them: from before the first file is written until all are gone. */
const workspaces = new Set<string>()
let exitHookInstalled = false

function cleanUpOnExit(): void {
  if (exitHookInstalled) return
  exitHookInstalled = true
  process.once('exit', endEverything)
}

/** False once nothing is left in the group. */
function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-pid, signal)
    return true
  } catch {
    return false
  }
}

async function isGoneWithin(pid: number, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, END_POLL_MS))
    if (!signalGroup(pid, 0)) return true
  }
  return false
}

/**
 * Stops a detached child's process group and resolves once it is gone. The
 * group is asked first and killed after `graceMs`: `wrangler dev` can ignore
 * SIGTERM and would otherwise run on, holding its port, with no one left to
 * stop it. A group already gone is fine.
 */
export async function endProcessGroup(pid: number, graceMs = END_GRACE_MS): Promise<void> {
  if (!signalGroup(pid, 'SIGTERM')) return
  if (await isGoneWithin(pid, graceMs)) return
  if (signalGroup(pid, 'SIGKILL')) await isGoneWithin(pid, KILL_SETTLE_MS)
}

/**
 * Kills every group still watched and removes every workspace still held.
 * Runs when this process exits, since in their own groups they outlive it.
 * What a killed process could not end, the next run looks for
 * (`leftover-groups.ts`).
 */
function endEverything(): void {
  // The installs and build checks of starts still under way: they write there.
  killTrackedGroups()
  for (const pid of running) signalGroup(pid, 'SIGKILL')
  running.clear()
  // Removing one takes time, and this process may itself be killed before it
  // is done: every group is ended first, then every file holding values.
  for (const dir of workspaces) for (const name of VALUE_FILES) removeSync(join(dir, name))
  for (const dir of workspaces) removeSync(dir)
  workspaces.clear()
}

function removeSync(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 2 })
  } catch {
    // Left to the system's own cleaning of its temporary files.
  }
}

/** Has `dir` removed if this process exits first. Called before anything is written there. */
export function holdWorkspace(dir: string): void {
  cleanUpOnExit()
  workspaces.add(dir)
}

/** Removes a workspace; one that cannot be removed now is tried again on exit. */
export async function removeWorkspace(dir: string): Promise<void> {
  try {
    await rm(dir, { recursive: true, force: true, maxRetries: 2 })
    workspaces.delete(dir)
  } catch {
    // Still held.
  }
}

/**
 * Holds a detached child's process group from now until it is gone, reporting
 * it to `watcher`, and never lets it outlive this process. When the child
 * exits, whatever it started goes too, and only then is its number, which the
 * system may give out again, let go.
 */
export function watchProcessGroup(
  child: ChildProcess,
  watcher?: ProcessGroupWatcher,
  end: (pid: number) => Promise<void> = endProcessGroup,
): void {
  const pid = child.pid
  if (!pid) return
  cleanUpOnExit()
  running.add(pid)
  watcher?.started(pid)
  child.once('exit', () => {
    void end(pid).then(() => {
      running.delete(pid)
      watcher?.stopped(pid)
    })
  })
}
