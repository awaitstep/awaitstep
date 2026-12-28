/**
 * What the deployer and the test-session runner ask of a sandbox: one
 * container, reached by name. The Worker entry hands them a factory for it, so
 * this package's main entry imports nothing of one runtime.
 *
 * Only {@link SandboxHandle.start} starts a container. Every other call on a
 * sandbox whose container is not running fails with
 * {@link SANDBOX_NOT_RUNNING} and starts nothing: a late call after
 * `destroy()` can never bring a container back.
 */
export interface SandboxHandle {
  /** Starts the container when none runs, and sets how long it may go unused. */
  start(options: SandboxStartOptions): Promise<void>
  /** Runs a command line with `bash` and waits for it to exit. */
  exec(command: string, options?: SandboxExecOptions): Promise<SandboxExecResult>
  /** Creates or replaces a file. The parent directory must exist. */
  writeFile(path: string, content: string): Promise<void>
  /** A file's bytes. */
  readFile(path: string): Promise<Uint8Array>
  /** Starts a command line that outlives the call, under an id that is free. */
  startProcess(command: string, options: SandboxProcessOptions): Promise<void>
  /** A started process, or null when the container holds none by that id. */
  getProcess(id: string): Promise<SandboxProcess | null>
  listProcesses(): Promise<SandboxProcess[]>
  /** Ends a process and everything it started. Nothing happens when it is not running. */
  killProcess(id: string): Promise<void>
  /** What a process has written so far, from the start, up to a fixed size. */
  getProcessLogs(id: string): Promise<SandboxProcessLogs>
  /** Waits until something in the container accepts connections on `port`. */
  waitForPort(port: number, options: SandboxWaitForPortOptions): Promise<void>
  /** Sends a request to a port of the container. */
  containerFetch(url: string, init: SandboxFetchInit, port: number): Promise<Response>
  /** Stops the container at once and forgets the sandbox. Safe to call again. */
  destroy(): Promise<void>
}

export interface SandboxStartOptions {
  /**
   * How long the container keeps running once nothing calls the sandbox. The
   * platform stops it after that, whatever still runs inside.
   */
  inactivityTimeoutMs: number
  /**
   * The container's size: a named instance type, or its own measures. Default:
   * {@link DEFAULT_SANDBOX_INSTANCE}. Read only where the sandbox picks among
   * configured images; otherwise the configuration holds the one size.
   */
  instance?: SandboxInstance
  /**
   * Which of the configured images to start, where the configuration names
   * several for the sandbox to pick from. Default: `sandbox`.
   */
  image?: string
}

/** A container's size, as the platform's `start()` takes it. */
export type SandboxInstance =
  | 'lite'
  | 'basic'
  | 'standard-1'
  | 'standard-2'
  | 'standard-3'
  | 'standard-4'
  | { vcpu: number; memoryMib: number; diskMb: number }

/**
 * A quarter of a CPU, 1 GiB of memory and 4 GB of disk: the least that holds
 * wrangler, an npm install and esbuild together.
 */
export const DEFAULT_SANDBOX_INSTANCE: SandboxInstance = 'basic'

export interface SandboxExecOptions {
  cwd?: string
  env?: Record<string, string>
  /** The command is stopped after this long, and the call fails. */
  timeout?: number
  /** Receives output as it is written. The result still carries all of it. */
  onOutput?: (stream: 'stdout' | 'stderr', data: string) => void | Promise<void>
}

export interface SandboxExecResult {
  /** Whether the command exited with code 0. */
  success: boolean
  exitCode: number
  stdout: string
  stderr: string
}

export interface SandboxProcessOptions {
  /** Letters, digits, `-` and `_`: it names a directory in the container. */
  processId: string
  cwd?: string
  env?: Record<string, string>
}

export interface SandboxProcess {
  id: string
  /** `exited` covers a process that ended any way, with or without an exit code. */
  status: 'starting' | 'running' | 'exited'
}

export interface SandboxProcessLogs {
  stdout: string
  stderr: string
  /** A log has grown past what one read returns: this is its start, and the rest is left out. */
  truncated: boolean
}

export interface SandboxWaitForPortOptions {
  /** How long to wait, in milliseconds. */
  timeout: number
  /** Stop waiting, and fail, as soon as this process has exited. */
  processId?: string
}

export interface SandboxFetchInit {
  method?: string
  headers?: Record<string, string>
  body?: string
}

/** The message of the error a call on a sandbox with no running container fails with. */
export const SANDBOX_NOT_RUNNING = 'Sandbox container is not running'

/** How the message of the error a `start` that brought up no container fails with begins. */
export const SANDBOX_NOT_STARTED = 'Sandbox container could not start'

/**
 * What a person is told when no container came up. The platform refuses a
 * start past the number of containers the configuration allows at once, which
 * is the usual reason, and one that passes by itself.
 */
export const NO_SANDBOX_CONTAINER =
  'No container could be started. The instance may be at its container limit: try again in a moment.'

/** Whether a `start` failed because no container came up. Read from the message, as {@link isSandboxNotRunning}. */
export function isSandboxNotStarted(error: unknown): boolean {
  return error instanceof Error && error.message.includes(SANDBOX_NOT_STARTED)
}

/**
 * Whether a call failed because the sandbox has no running container. Read
 * from the message: an error keeps nothing else across the call into the
 * sandbox's Durable Object.
 */
export function isSandboxNotRunning(error: unknown): boolean {
  return error instanceof Error && error.message.includes(SANDBOX_NOT_RUNNING)
}

const DURATION_UNITS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000 }

/**
 * A duration setting such as `90s`, `5m` or `1h`, in milliseconds; a bare
 * number is seconds. Anything else, zero included, is `fallbackMs`.
 */
export function durationMs(value: string | undefined, fallbackMs: number): number {
  const match = /^(\d+)([smh]?)$/.exec(value?.trim() ?? '')
  if (!match) return fallbackMs
  const ms = Number(match[1]) * DURATION_UNITS[match[2] || 's']!
  return ms > 0 ? ms : fallbackMs
}
