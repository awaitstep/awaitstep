/**
 * Static ambient types for the Cloudflare Workers/Workflows runtime, shared
 * by every editor. Workflow-specific declarations (the Env interface, node
 * output consts, runGraph) are generated per workflow by context-dts.ts and
 * layered on top.
 */
export const CF_RUNTIME_DTS = `
// ── Cloudflare Workflows API ──

declare type WorkflowBackoff = "constant" | "linear" | "exponential";

declare interface WorkflowStepConfig {
  retries?: {
    /** Total number of attempts. Use Infinity for unlimited retries. Default: 5 */
    limit: number;
    /** Delay between attempts in ms or human-readable format (e.g. "10 seconds"). Default: 10000 */
    delay: string | number;
    /** Backoff algorithm between retries. Default: "exponential" */
    backoff?: WorkflowBackoff;
  };
  /** Per-attempt timeout in ms or human-readable format (e.g. "10 minutes"). Default: "10 minutes" */
  timeout?: string | number;
}

declare interface StepContext {
  /** Current retry attempt number. 1 on first try, 2 on first retry, etc. */
  attempt: number;
}

declare interface WorkflowStep {
  /** Execute a durable step. Result is persisted — if interrupted, resumes from last successful step. */
  do<T>(name: string, callback: (ctx: StepContext) => Promise<T>): Promise<T>;
  /** Execute a durable step with retry/timeout configuration. */
  do<T>(name: string, config: WorkflowStepConfig, callback: (ctx: StepContext) => Promise<T>): Promise<T>;

  /** Sleep for a relative duration. Accepts ms or human-readable ("10 seconds", "1 hour", "7 days"). Max 365 days. */
  sleep(name: string, duration: string | number): Promise<void>;

  /** Sleep until a specific Date or UNIX timestamp (ms). */
  sleepUntil(name: string, timestamp: Date | number): Promise<void>;

  /** Wait for an external event. Type: alphanumeric + hyphens + underscores only (no dots), max 100 chars. Default timeout: 24 hours, max: 365 days. Throws on timeout — wrap in try-catch to continue. */
  waitForEvent<T = unknown>(name: string, options: { type: string; timeout?: string | number }): Promise<T>;
}

declare interface WorkflowEvent<T = any> {
  /** The input data passed when creating the workflow instance */
  payload: Readonly<T>;
  /** When the instance was created */
  timestamp: Date;
  /** Unique identifier for this run */
  instanceId: string;
}

/** Throw inside step.do() to stop retries immediately and fail the Workflow instance. */
declare class NonRetryableError extends Error {
  constructor(message: string, name?: string);
}

// No step global: a step's code runs inside a step and does not start another.

// A step's event is declared by the workflow context, on any provider.

/** Step callback context with retry attempt info */
declare const ctx: StepContext;

// ── Cloudflare Workers Environment Bindings ──

declare interface KVNamespace {
  get(key: string, options?: { type?: "text" | "json" | "arrayBuffer" | "stream"; cacheTtl?: number }): Promise<any>;
  getWithMetadata<M = unknown>(key: string, options?: { type?: string }): Promise<{ value: any; metadata: M | null }>;
  put(key: string, value: string | ArrayBuffer | ReadableStream, options?: { expiration?: number; expirationTtl?: number; metadata?: any }): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<{ keys: { name: string; expiration?: number; metadata?: any }[]; list_complete: boolean; cursor?: string }>;
}

declare interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  exec(query: string): Promise<D1ExecResult>;
  dump(): Promise<ArrayBuffer>;
}

declare interface D1PreparedStatement {
  bind(...values: any[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
  run(): Promise<D1Result>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  raw<T = unknown[]>(): Promise<T[]>;
}

declare interface D1Result<T = unknown> {
  results?: T[];
  success: boolean;
  error?: string;
  meta?: { duration: number; changes: number; last_row_id: number; changed_db: boolean; size_after: number; rows_read: number; rows_written: number };
}

declare interface D1ExecResult {
  count: number;
  duration: number;
}

declare interface R2Bucket {
  get(key: string): Promise<R2ObjectBody | null>;
  head(key: string): Promise<R2Object | null>;
  put(key: string, value: ReadableStream | ArrayBuffer | string | Blob | null, options?: { httpMetadata?: Record<string, string>; customMetadata?: Record<string, string> }): Promise<R2Object>;
  delete(key: string | string[]): Promise<void>;
  list(options?: { prefix?: string; limit?: number; cursor?: string; delimiter?: string }): Promise<{ objects: R2Object[]; truncated: boolean; cursor?: string; delimitedPrefixes: string[] }>;
}

declare interface R2Object {
  key: string;
  version: string;
  size: number;
  etag: string;
  httpEtag: string;
  uploaded: Date;
  httpMetadata?: Record<string, string>;
  customMetadata?: Record<string, string>;
}

declare interface R2ObjectBody extends R2Object {
  body: ReadableStream;
  bodyUsed: boolean;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
  json<T = unknown>(): Promise<T>;
  blob(): Promise<Blob>;
}

declare interface Queue<T = unknown> {
  send(message: T, options?: { contentType?: "text" | "bytes" | "json" | "v8"; delaySeconds?: number }): Promise<void>;
  sendBatch(messages: { body: T; contentType?: string; delaySeconds?: number }[]): Promise<void>;
}

declare interface ServiceBinding {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

/** A service or Browser Rendering binding, as the generated Env types it. */
declare interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  [method: string]: any;
}

/** Workers AI. */
declare interface Ai {
  run(model: string, inputs: Record<string, any>, options?: Record<string, any>): Promise<any>;
  [method: string]: any;
}

/** A Vectorize index. */
declare interface VectorizeIndex {
  query(vector: number[], options?: Record<string, any>): Promise<any>;
  insert(vectors: { id: string; values: number[]; metadata?: Record<string, any> }[]): Promise<any>;
  upsert(vectors: { id: string; values: number[]; metadata?: Record<string, any> }[]): Promise<any>;
  [method: string]: any;
}

/** An Analytics Engine dataset. */
declare interface AnalyticsEngineDataset {
  writeDataPoint(point?: { indexes?: string[]; blobs?: (string | ArrayBuffer | null)[]; doubles?: number[] }): void;
}

/** A Hyperdrive config: connect a database driver with these. */
declare interface Hyperdrive {
  readonly connectionString: string;
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly password: string;
  readonly database: string;
}

declare interface Workflow<T = unknown> {
  /** Create a new workflow instance */
  create(options?: { id?: string; params?: T; retention?: { successRetention?: string | number; errorRetention?: string | number } }): Promise<WorkflowInstance>;
  /** Get an existing workflow instance by ID */
  get(id: string): Promise<WorkflowInstance>;
}

declare interface WorkflowInstance {
  id: string;
  status(): Promise<{ status: string; error?: { name: string; message: string }; output?: unknown }>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  terminate(): Promise<void>;
  restart(): Promise<void>;
  sendEvent(event: { type: string; payload?: unknown }): Promise<void>;
}

// ── Worker handler arguments (what the generated worker.ts adapts) ──

declare interface ExecutionContext {
  /** Keeps the worker alive until the promise settles, after the response is sent. */
  waitUntil(promise: Promise<unknown>): void;
  /** On an uncaught exception, forwards the request to the origin instead of failing it. */
  passThroughOnException(): void;
}

declare interface Message<Body = unknown> {
  readonly id: string;
  readonly timestamp: Date;
  readonly body: Body;
  readonly attempts: number;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}

declare interface MessageBatch<Body = unknown> {
  readonly queue: string;
  readonly messages: readonly Message<Body>[];
  ackAll(): void;
  retryAll(options?: { delaySeconds?: number }): void;
}

declare interface ScheduledController {
  readonly scheduledTime: number;
  readonly cron: string;
  noRetry(): void;
}

// ── Module shims for generated imports ──

declare module "cloudflare:workers" {
  export class WorkflowEntrypoint<E = unknown, P = unknown> {
    env: E;
    run(event: WorkflowEvent<P>, step: WorkflowStep): Promise<unknown>;
  }
  export class WorkerEntrypoint<E = unknown> {
    env: E;
  }
  export class NonRetryableError extends Error {
    constructor(message: string, name?: string);
  }
}

// Web APIs (fetch, crypto, console, timers) come from the editor's worker lib.
`
