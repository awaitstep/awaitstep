import { DurableObject } from 'cloudflare:workers'
import { Files } from '@cloudflare/sandbox'
import { ContainerSandbox } from '../container-sandbox.js'
import type {
  SandboxExecOptions,
  SandboxExecResult,
  SandboxFetchInit,
  SandboxHandle,
  SandboxProcess,
  SandboxProcessLogs,
  SandboxProcessOptions,
  SandboxStartOptions,
  SandboxWaitForPortOptions,
} from '../handle.js'

/**
 * The Durable Object behind every sandbox: one container, started by
 * {@link Sandbox.start} and by nothing else. A Worker with a sandbox binding
 * exports this class from its entry, under the name its configuration gives
 * the binding's class. It runs on Workers only; everything it does is
 * {@link ContainerSandbox}'s.
 */
export class Sandbox extends DurableObject<object> implements SandboxHandle {
  private readonly sandbox: ContainerSandbox

  constructor(ctx: DurableObjectState, env: object) {
    super(ctx, env)
    const container = ctx.container
    if (!container) throw new Error('No container is configured for the sandbox')
    this.sandbox = new ContainerSandbox(container, new Files(container), ctx.storage)
    // A restart loses the container's inactivity timeout; nothing runs before it is back.
    void ctx.blockConcurrencyWhile(() => this.sandbox.restore())
  }

  /** An alarm an earlier version of this class left set. There is nothing to do. */
  async alarm(): Promise<void> {}

  async start(options: SandboxStartOptions): Promise<void> {
    try {
      await this.sandbox.start(options)
    } catch (err) {
      // A person is told only that no container came up; why is kept here.
      console.error('sandbox: start', err instanceof Error ? err.message : String(err))
      throw err
    }
  }

  exec(command: string, options?: SandboxExecOptions): Promise<SandboxExecResult> {
    return this.sandbox.exec(command, options)
  }

  writeFile(path: string, content: string): Promise<void> {
    return this.sandbox.writeFile(path, content)
  }

  readFile(path: string): Promise<Uint8Array> {
    return this.sandbox.readFile(path)
  }

  startProcess(command: string, options: SandboxProcessOptions): Promise<void> {
    return this.sandbox.startProcess(command, options)
  }

  getProcess(id: string): Promise<SandboxProcess | null> {
    return this.sandbox.getProcess(id)
  }

  listProcesses(): Promise<SandboxProcess[]> {
    return this.sandbox.listProcesses()
  }

  killProcess(id: string): Promise<void> {
    return this.sandbox.killProcess(id)
  }

  getProcessLogs(id: string): Promise<SandboxProcessLogs> {
    return this.sandbox.getProcessLogs(id)
  }

  waitForPort(port: number, options: SandboxWaitForPortOptions): Promise<void> {
    return this.sandbox.waitForPort(port, options)
  }

  containerFetch(url: string, init: SandboxFetchInit, port: number): Promise<Response> {
    return this.sandbox.containerFetch(url, init, port)
  }

  destroy(): Promise<void> {
    return this.sandbox.destroy()
  }
}
