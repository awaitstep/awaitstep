import {
  DEFAULT_SANDBOX_INSTANCE,
  SANDBOX_NOT_RUNNING,
  SANDBOX_NOT_STARTED,
  type SandboxExecOptions,
  type SandboxExecResult,
  type SandboxFetchInit,
  type SandboxHandle,
  type SandboxInstance,
  type SandboxProcess,
  type SandboxProcessLogs,
  type SandboxProcessOptions,
  type SandboxStartOptions,
  type SandboxWaitForPortOptions,
} from './handle.js'

/** The part of the platform's container (`ctx.container` in a Durable Object) a sandbox uses. */
export interface SandboxContainer {
  readonly running: boolean
  /**
   * The images the Worker's configuration names, by their key, where each
   * start picks one. Absent or empty where the configuration holds the one
   * image and size every container gets.
   */
  readonly images?: Record<string, string>
  start(options: SandboxContainerStartOptions): void
  exec(argv: string[], options?: SandboxContainerExecOptions): Promise<SandboxContainerProcess>
  destroy(): Promise<void>
  getTcpPort(port: number): { fetch(url: string, init?: SandboxFetchInit): Promise<Response> }
  setInactivityTimeout(durationMs: number): Promise<void>
}

export interface SandboxContainerStartOptions {
  enableInternet: boolean
  image?: string
  instance?: SandboxInstance
}

export interface SandboxContainerExecOptions {
  cwd?: string
  env?: Record<string, string>
  stdout?: 'pipe' | 'ignore'
  stderr?: 'pipe' | 'ignore' | 'combined'
}

export interface SandboxContainerProcess {
  readonly stdout: ReadableStream<Uint8Array> | null
  readonly stderr: ReadableStream<Uint8Array> | null
  readonly exitCode: Promise<number>
  output(): Promise<{ stdout: ArrayBuffer; stderr: ArrayBuffer; exitCode: number }>
}

/** File calls on the container: the Sandbox SDK's `Files`. */
export interface SandboxFiles {
  writeFile(path: string, content: string): Promise<void>
  readFile(path: string): Promise<Response>
}

/** The sandbox's own record, kept by its Durable Object. */
export interface SandboxStorage {
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): Promise<void>
  deleteAll(): Promise<void>
}

const INACTIVITY_KEY = 'inactivityTimeoutMs'
const MAX_INACTIVITY_MS = 6 * 60 * 60_000
/** The most of each of a process's logs one read returns. */
const MAX_LOG_BYTES = 2 * 1024 * 1024
const DEFAULT_IMAGE = 'sandbox'
const WORKSPACE = '/workspace'
/** A command sees none of the image's variables but PATH; npm and wrangler look for a home. */
const BASE_ENV: Record<string, string> = { HOME: '/root' }

/** One directory per started process: its pid, its output and, once it ends, its exit code. */
const PROCESS_ROOT = '/var/lib/awaitstep/processes'
const PROCESS_ID = /^[A-Za-z0-9_-]{1,100}$/

// Runs the command in its own process group, so ending the group ends what it
// started too. The process id and the exit code are each written beside their
// file and renamed into place: a reader never sees half a file.
const RUN = `dir=$1; shift
setsid sh -c 'echo "$$ $(cat /proc/sys/kernel/random/boot_id)" >"$0/pid.tmp" &&
	mv "$0/pid.tmp" "$0/pid"; exec "$@"' \\
	"$dir" "$@" >"$dir/stdout.log" 2>"$dir/stderr.log"
echo "$?" >"$dir/exit-code.tmp" && mv "$dir/exit-code.tmp" "$dir/exit-code"`

// current DIR: reads the directory's process id into $pid, when it was started
// in this instance. alive PID: whether it still runs; one that has ended and
// that nothing has collected still answers a signal, and is not running.
// state DIR: prints what the process is doing.
const STATE = `current() {
	read -r pid boot 2>/dev/null <"$1/pid" &&
		[ "$boot" = "$(cat /proc/sys/kernel/random/boot_id)" ]
}
alive() {
	kill -0 "$1" 2>/dev/null && ! grep -q '^State:[[:space:]]*Z' "/proc/$1/status" 2>/dev/null
}
state() {
	if [ ! -d "$1" ]; then echo missing
	elif [ -e "$1/exit-code" ]; then echo exited
	elif [ ! -e "$1/pid" ]; then echo starting
	elif current "$1" && alive "$pid"; then echo running
	else echo exited
	fi
}`

const STATUS = `${STATE}
state "$1"`

const LIST = `${STATE}
for dir in "$1"/*; do
	[ -d "$dir" ] && echo "$(basename "$dir") $(state "$dir")"
done
exit 0`

// TERM to the group, then KILL to whatever of it is still there five seconds
// on: the process itself may go at once and leave something it started. One
// whose exit is recorded is left alone, its group's number may be another's by
// now. `-s 0`, not `-0`: sh takes a group (a negative number) only that way.
const KILL = `${STATE}
[ -e "$1/exit-code" ] && exit 0
current "$1" && kill -s 0 -- "-$pid" 2>/dev/null || exit 0
kill -s TERM -- "-$pid" 2>/dev/null
tries=0
while kill -s 0 -- "-$pid" 2>/dev/null && [ "$tries" -lt 25 ]; do sleep 0.2; tries=$((tries + 1)); done
kill -s KILL -- "-$pid" 2>/dev/null
exit 0`

// The start of each log, up to $2 bytes; exits 4 when more was left out. The
// files are the process's to fill (and, with what runs in a container, to
// replace): no read is longer than its limit, whatever a file turns out to be.
const LOGS = `[ -d "$1" ] || exit 3
head -c "$2" "$1/stdout.log" 2>/dev/null
{ head -c "$2" "$1/stderr.log" 2>/dev/null; } >&2
for log in stdout stderr; do
	[ "$(head -c "$(($2 + 1))" "$1/$log.log" 2>/dev/null | wc -c)" -gt "$2" ] && exit 4
done
exit 0`

// A connection, not a response: with nothing listening a request can still be
// answered by whatever sits in front. Exits 3 when the process ended first.
const WAIT_FOR_PORT = `end=$(( $(date +%s) + $2 ))
while :; do
	(exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null && exit 0
	[ -n "$3" ] && [ -e "$3/exit-code" ] && exit 3
	[ "$(date +%s)" -ge "$end" ] && exit 4
	sleep 0.2
done`

const PROCESS_STATES: Record<string, SandboxProcess['status']> = {
  starting: 'starting',
  running: 'running',
  exited: 'exited',
}

function text(bytes: ArrayBuffer): string {
  return new TextDecoder().decode(bytes)
}

/**
 * Reads a stream to its end, handing each piece on as it arrives. A listener
 * that fails is not heard again; the stream is still read to its end, so the
 * command is not left blocked on output nobody takes.
 */
async function drain(
  stream: ReadableStream<Uint8Array> | null,
  onChunk: (data: string) => void | Promise<void>,
): Promise<string> {
  if (!stream) return ''
  const decoder = new TextDecoder()
  const reader = stream.getReader()
  let all = ''
  let listening = true
  for (;;) {
    const { done, value } = await reader.read()
    const data = done ? decoder.decode() : decoder.decode(value, { stream: true })
    if (data) {
      all += data
      if (listening) {
        try {
          await onChunk(data)
        } catch {
          listening = false
        }
      }
    }
    if (done) return all
  }
}

/**
 * A sandbox on the platform's container. A container starts in
 * {@link ContainerSandbox.start} and nowhere else: every other call needs one
 * running, so nothing that arrives late can start a container nobody stops.
 */
export class ContainerSandbox implements SandboxHandle {
  constructor(
    private readonly container: SandboxContainer,
    private readonly files: SandboxFiles,
    private readonly storage: SandboxStorage,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  /**
   * Sets the inactivity timeout again on a container found running. The
   * platform forgets it whenever the Durable Object restarts, and a container
   * without one is stopped as soon as its object goes quiet.
   */
  async restore(): Promise<void> {
    if (!this.container.running) return
    try {
      const timeout = await this.storage.get<number>(INACTIVITY_KEY)
      if (timeout) await this.container.setInactivityTimeout(timeout)
    } catch {
      // Not worth failing every later call over, `destroy` among them: the
      // container is then stopped the sooner, once its object goes quiet.
    }
  }

  async start(options: SandboxStartOptions): Promise<void> {
    // The platform takes no more than six hours, and refuses the rest.
    const inactivityTimeoutMs = Math.min(options.inactivityTimeoutMs, MAX_INACTIVITY_MS)
    // Before the container: a restart between the two still finds the timeout.
    await this.storage.put(INACTIVITY_KEY, inactivityTimeoutMs)
    const starting = !this.container.running
    // A configuration that cannot start one is not the platform turning one away.
    const startOptions = starting ? this.startOptions(options) : undefined
    try {
      // The platform refuses a start past the number of containers the
      // configuration allows at once: here, or once the container is waited for.
      if (startOptions) this.container.start(startOptions)
      await this.container.setInactivityTimeout(inactivityTimeoutMs)
      // `start` returns before the container is up. A first command waits for
      // it, and fails without it.
      if (starting) await this.cameUp()
    } catch (err) {
      // Without its timeout, or half up, a container is not one to leave running.
      await this.destroy().catch(() => {})
      if (!starting) throw err
      const reason = err instanceof Error ? err.message : String(err)
      throw new Error(`${SANDBOX_NOT_STARTED}: ${reason}`, { cause: err })
    }
  }

  /**
   * What the platform is asked to start. A configuration that names images
   * leaves the image and the size to each start; one that holds a single
   * image and size takes neither here.
   */
  private startOptions(options: SandboxStartOptions): SandboxContainerStartOptions {
    // npm installs and wrangler's uploads both leave the container.
    const enableInternet = true
    const images = this.container.images ?? {}
    if (Object.keys(images).length === 0) return { enableInternet }
    const name = options.image ?? DEFAULT_IMAGE
    const image = images[name]
    if (!image) throw new Error(`No "${name}" image is configured for the sandbox`)
    return { enableInternet, image, instance: options.instance ?? DEFAULT_SANDBOX_INSTANCE }
  }

  private async cameUp(): Promise<void> {
    const probe = await this.container.exec(['true'], { stdout: 'ignore', stderr: 'ignore' })
    const exitCode = await probe.exitCode
    if (exitCode !== 0) throw new Error(`the container's first command exited ${exitCode}`)
  }

  async exec(command: string, options: SandboxExecOptions = {}): Promise<SandboxExecResult> {
    const seconds = options.timeout ? wholeSeconds(options.timeout) : 0
    const argv = ['bash', '-c', command]
    const startedAt = Date.now()
    const run = await this.run(
      seconds ? ['timeout', '--kill-after=5', `${seconds}`, ...argv] : argv,
      { cwd: options.cwd, env: options.env, onOutput: options.onOutput },
    )
    // 124 is `timeout` ending the command, 137 its kill of one that would not
    // end. A command can exit with either by itself (137 is also the kernel's
    // kill for memory): only one that ran its whole time was stopped for it.
    const ranOut = seconds > 0 && Date.now() - startedAt >= seconds * 1000
    if (ranOut && (run.exitCode === 124 || run.exitCode === 137)) {
      throw new Error(`Command timed out after ${seconds}s`)
    }
    return { success: run.exitCode === 0, ...run }
  }

  async writeFile(path: string, content: string): Promise<void> {
    await this.live(() => this.files.writeFile(path, content))
  }

  async readFile(path: string): Promise<Uint8Array> {
    return this.live(async () => {
      const response = await this.files.readFile(path)
      return new Uint8Array(await response.arrayBuffer())
    })
  }

  async startProcess(command: string, options: SandboxProcessOptions): Promise<void> {
    const dir = processDir(options.processId)
    const made = await this.run([
      'sh',
      '-c',
      'mkdir -p "$1" && mkdir "$2"',
      'sh',
      PROCESS_ROOT,
      dir,
    ])
    if (made.exitCode !== 0) throw new Error('A process already uses that id')
    const launched = await this.live(() =>
      // Its output goes to its own files, which lets it outlive this call.
      this.container.exec(['sh', '-c', RUN, 'sh', dir, 'bash', '-c', command], {
        cwd: options.cwd ?? WORKSPACE,
        env: { ...BASE_ENV, ...options.env },
        stdout: 'ignore',
        stderr: 'ignore',
      }),
    )
    // Nobody waits for it; a container destroyed under it is not an error to report.
    launched.exitCode.catch(() => {})
    // The process records its id a moment after the call returns: wait, so a
    // caller that reads it straight away finds it running.
    for (let tries = 0; tries < 50; tries++) {
      if ((await this.getProcess(options.processId))?.status !== 'starting') return
      await this.sleep(100)
    }
  }

  async getProcess(id: string): Promise<SandboxProcess | null> {
    const { stdout } = await this.run(['sh', '-c', STATUS, 'sh', processDir(id)])
    const status = PROCESS_STATES[stdout.trim()]
    return status ? { id, status } : null
  }

  async listProcesses(): Promise<SandboxProcess[]> {
    const { stdout } = await this.run(['sh', '-c', LIST, 'sh', PROCESS_ROOT])
    const processes: SandboxProcess[] = []
    for (const line of stdout.split('\n')) {
      const [id, state] = line.trim().split(' ')
      const status = PROCESS_STATES[state ?? '']
      if (id && status) processes.push({ id, status })
    }
    return processes
  }

  async killProcess(id: string): Promise<void> {
    await this.run(['sh', '-c', KILL, 'sh', processDir(id)])
  }

  async getProcessLogs(id: string): Promise<SandboxProcessLogs> {
    const logs = await this.run(['sh', '-c', LOGS, 'sh', processDir(id), `${MAX_LOG_BYTES}`])
    // The id can be a caller's secret: it stays out of the message.
    if (logs.exitCode !== 0 && logs.exitCode !== 4) throw new Error('Process not found')
    return { stdout: logs.stdout, stderr: logs.stderr, truncated: logs.exitCode === 4 }
  }

  async waitForPort(port: number, options: SandboxWaitForPortOptions): Promise<void> {
    // Both reach a shell's arithmetic, which runs what a string can carry.
    if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('Not a port')
    const seconds = wholeSeconds(options.timeout)
    const dir = options.processId ? processDir(options.processId) : ''
    const waited = await this.run([
      'bash',
      '-c',
      WAIT_FOR_PORT,
      'bash',
      `${port}`,
      `${seconds}`,
      dir,
    ])
    if (waited.exitCode === 0) return
    throw new Error(
      waited.exitCode === 3
        ? `The process exited before port ${port} opened`
        : `Port ${port} did not open within ${seconds}s`,
    )
  }

  async containerFetch(url: string, init: SandboxFetchInit, port: number): Promise<Response> {
    return this.live(() => this.container.getTcpPort(port).fetch(url, init))
  }

  async destroy(): Promise<void> {
    try {
      if (this.container.running) await this.container.destroy()
    } finally {
      // Whatever the container answered, the sandbox's record goes.
      await this.storage.deleteAll()
    }
  }

  /** Runs one program to its end. Not through a shell: `argv` is what runs. */
  private async run(
    argv: string[],
    options: Pick<SandboxExecOptions, 'cwd' | 'env' | 'onOutput'> = {},
  ): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    return this.live(async () => {
      const process = await this.container.exec(argv, {
        cwd: options.cwd ?? WORKSPACE,
        env: { ...BASE_ENV, ...options.env },
      })
      const onOutput = options.onOutput
      if (!onOutput) {
        const output = await process.output()
        return {
          exitCode: output.exitCode,
          stdout: text(output.stdout),
          stderr: text(output.stderr),
        }
      }
      const [stdout, stderr] = await Promise.all([
        drain(process.stdout, (data) => onOutput('stdout', data)),
        drain(process.stderr, (data) => onOutput('stderr', data)),
      ])
      return { exitCode: await process.exitCode, stdout, stderr }
    })
  }

  /**
   * Runs `work` against a running container. With none running it fails, and a
   * failure that the container's stopping caused reads the same way.
   */
  private async live<T>(work: () => Promise<T>): Promise<T> {
    if (!this.container.running) throw new Error(SANDBOX_NOT_RUNNING)
    try {
      return await work()
    } catch (err) {
      if (!this.container.running) throw new Error(SANDBOX_NOT_RUNNING, { cause: err })
      throw err
    }
  }
}

/** A time limit as whole seconds, for a command line: a number, whatever it was handed. */
function wholeSeconds(ms: number): number {
  const seconds = Math.ceil(ms / 1000)
  if (!Number.isSafeInteger(seconds) || seconds < 1) throw new Error('Not a time limit')
  return seconds
}

function processDir(id: string): string {
  if (!PROCESS_ID.test(id)) throw new Error('A process id may hold letters, digits, - and _ only')
  return `${PROCESS_ROOT}/${id}`
}
