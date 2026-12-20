import type { ChildProcess } from 'node:child_process'
import type { ProcessGroupWatcher } from '@awaitstep/codegen'

/** Stops a detached child's process group; one already gone is fine. */
export function endProcessGroup(pid: number): void {
  try {
    process.kill(-pid, 'SIGTERM')
  } catch {
    // Already gone, or never started.
  }
}

/**
 * Reports a detached child's process group to `watcher` from now until it
 * exits. When the child exits on its own, whatever it started goes too, and
 * the watcher stops holding a number the system may give out again.
 */
export function watchProcessGroup(
  child: ChildProcess,
  watcher: ProcessGroupWatcher | undefined,
  end: (pid: number) => void = endProcessGroup,
): void {
  const pid = child.pid
  if (!pid) return
  watcher?.started(pid)
  child.once('exit', () => {
    end(pid)
    watcher?.stopped(pid)
  })
}
