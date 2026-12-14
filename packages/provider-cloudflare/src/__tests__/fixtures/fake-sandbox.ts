import type { SandboxExecResult, SandboxHandle } from '../../sandbox/handle.js'

/** What a command answered: successful and silent unless told otherwise. */
export function execResult(result: Partial<SandboxExecResult> = {}): SandboxExecResult {
  const success = result.success ?? true
  return { success, exitCode: success ? 0 : 1, stdout: '', stderr: '', ...result }
}

/**
 * A sandbox that accepts every write and command and keeps nothing. A test
 * replaces the calls it watches; the ones a deploy never makes fail loudly.
 */
export function fakeSandbox(overrides: Partial<SandboxHandle> = {}): SandboxHandle {
  const unused = async (): Promise<never> => {
    throw new Error('not expected of this sandbox')
  }
  return {
    async start() {},
    async writeFile() {},
    async exec() {
      return execResult()
    },
    async destroy() {},
    readFile: unused,
    startProcess: unused,
    getProcess: unused,
    listProcesses: unused,
    killProcess: unused,
    getProcessLogs: unused,
    waitForPort: unused,
    containerFetch: unused,
    ...overrides,
  }
}
