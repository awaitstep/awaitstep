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
  /** The container's size: a named instance type, or its own measures. Default: {@link DEFAULT_SANDBOX_INSTANCE}. */
  instance?: SandboxInstance
  /** Which of the configured images to start. Default: `sandbox`. */
  image?: string
}

const NAMED_INSTANCES = [
  'lite',
  'basic',
  'standard-1',
  'standard-2',
  'standard-3',
  'standard-4',
] as const

/** A container's size, as the platform's `start()` takes it. */
export type SandboxInstance =
  (typeof NAMED_INSTANCES)[number] | { vcpu: number; memoryMib: number; diskMb: number }

/**
 * A quarter of a CPU, 1 GiB of memory and 4 GB of disk: the least that holds
 * wrangler, an npm install and esbuild together.
 */
export const DEFAULT_SANDBOX_INSTANCE: SandboxInstance = 'basic'

/**
 * The size a setting names: one of the platform's instance types, by its
 * name now or its earlier one. Anything unknown or unset is the default.
 */
export function sandboxInstance(name: string | undefined): SandboxInstance {
  const asked = name?.trim() ?? ''
  const current = INSTANCE_ALIASES[asked] ?? asked
  return NAMED_INSTANCES.find((instance) => instance === current) ?? DEFAULT_SANDBOX_INSTANCE
}

/** The platform's earlier names for two of its types. */
const INSTANCE_ALIASES: Record<string, string> = { dev: 'lite', standard: 'standard-1' }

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
