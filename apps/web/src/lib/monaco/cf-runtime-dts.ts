/**
 * Static ambient types for the Cloudflare Workers/Workflows runtime, shared
 * by every editor. Workflow-specific declarations (the Env interface, node
 * output consts, runGraph) are generated per workflow by context-dts.ts and
 * layered on top.
 *
 * Written by hand rather than taken from `@cloudflare/workers-types`: that
 * package declares its own `Response`, `fetch` and the rest, which clash with
 * the editor's worker lib, and it is 600 KB. Where a value's shape is unknown
 * these say `any`, not `unknown`, so a step can read it without a cast.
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

declare type KVNamespaceValueType = "text" | "json" | "arrayBuffer" | "stream";

declare interface KVNamespaceGetOptions<Type = KVNamespaceValueType | undefined> {
  type?: Type;
  /** How long this location may answer from its cache, in seconds. */
  cacheTtl?: number;
}

declare interface KVNamespaceGetWithMetadataResult<Value, Metadata> {
  value: Value | null;
  metadata: Metadata | null;
  cacheStatus: string | null;
}

declare interface KVNamespacePutOptions {
  /** When the key expires, in seconds since the epoch. */
  expiration?: number;
  /** How many seconds from now the key expires. */
  expirationTtl?: number;
  metadata?: any;
}

declare interface KVNamespaceListOptions {
  prefix?: string | null;
  limit?: number;
  cursor?: string | null;
}

declare interface KVNamespaceListResult<Metadata = unknown> {
  keys: { name: string; expiration?: number; metadata?: Metadata }[];
  list_complete: boolean;
  /** Where the next page starts; absent on the last one. */
  cursor?: string;
  cacheStatus: string | null;
}

declare interface KVNamespace {
  get(key: string, options?: "text" | KVNamespaceGetOptions<"text" | undefined>): Promise<string | null>;
  get<T = any>(key: string, type: "json" | KVNamespaceGetOptions<"json">): Promise<T | null>;
  get(key: string, type: "arrayBuffer" | KVNamespaceGetOptions<"arrayBuffer">): Promise<ArrayBuffer | null>;
  get(key: string, type: "stream" | KVNamespaceGetOptions<"stream">): Promise<ReadableStream | null>;
  /** Several keys at once, as text or JSON. */
  get(keys: string[], options?: "text" | KVNamespaceGetOptions<"text" | undefined>): Promise<Map<string, string | null>>;
  get<T = any>(keys: string[], type: "json" | KVNamespaceGetOptions<"json">): Promise<Map<string, T | null>>;
  /** The type is only known when the code runs. */
  get(key: string, options: KVNamespaceValueType | KVNamespaceGetOptions<string>): Promise<any>;
  getWithMetadata<M = any>(key: string, options?: "text" | KVNamespaceGetOptions<"text" | undefined>): Promise<KVNamespaceGetWithMetadataResult<string, M>>;
  /** Untyped with one type argument: Cloudflare reads it as the value's, code written here before as the metadata's. */
  getWithMetadata<_ = any>(key: string, type: "json" | KVNamespaceGetOptions<"json">): Promise<KVNamespaceGetWithMetadataResult<any, any>>;
  getWithMetadata<T, M>(key: string, type: "json" | KVNamespaceGetOptions<"json">): Promise<KVNamespaceGetWithMetadataResult<T, M>>;
  getWithMetadata<M = any>(key: string, type: "arrayBuffer" | KVNamespaceGetOptions<"arrayBuffer">): Promise<KVNamespaceGetWithMetadataResult<ArrayBuffer, M>>;
  getWithMetadata<M = any>(key: string, type: "stream" | KVNamespaceGetOptions<"stream">): Promise<KVNamespaceGetWithMetadataResult<ReadableStream, M>>;
  getWithMetadata<M = any>(keys: string[], options?: "text" | KVNamespaceGetOptions<"text" | undefined>): Promise<Map<string, KVNamespaceGetWithMetadataResult<string, M>>>;
  getWithMetadata<_ = any>(keys: string[], type: "json" | KVNamespaceGetOptions<"json">): Promise<Map<string, KVNamespaceGetWithMetadataResult<any, any>>>;
  getWithMetadata<T, M>(keys: string[], type: "json" | KVNamespaceGetOptions<"json">): Promise<Map<string, KVNamespaceGetWithMetadataResult<T, M>>>;
  /** The type is only known when the code runs. */
  getWithMetadata<M = any>(key: string, options: KVNamespaceValueType | KVNamespaceGetOptions<string>): Promise<KVNamespaceGetWithMetadataResult<any, M>>;
  put(key: string, value: string | ArrayBuffer | ArrayBufferView | ReadableStream, options?: KVNamespacePutOptions): Promise<void>;
  delete(key: string): Promise<void>;
  list<Metadata = any>(options?: KVNamespaceListOptions): Promise<KVNamespaceListResult<Metadata>>;
}

declare interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  exec(query: string): Promise<D1ExecResult>;
  /** Reads that stay in order across replicas: "first-primary", "first-unconstrained" or an earlier bookmark. */
  withSession(constraintOrBookmark?: "first-primary" | "first-unconstrained" | (string & {})): D1DatabaseSession;
  dump(): Promise<ArrayBuffer>;
}

declare interface D1DatabaseSession {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  getBookmark(): string | null;
}

declare interface D1PreparedStatement {
  bind(...values: any[]): D1PreparedStatement;
  first<T = any>(column: string): Promise<T | null>;
  first<T = Record<string, any>>(): Promise<T | null>;
  run<T = Record<string, any>>(): Promise<D1Result<T>>;
  all<T = Record<string, any>>(): Promise<D1Result<T>>;
  raw<T = any[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
  raw<T = any[]>(options?: { columnNames?: false }): Promise<T[]>;
}

declare interface D1Meta {
  duration: number;
  changes: number;
  last_row_id: number;
  changed_db: boolean;
  size_after: number;
  rows_read: number;
  rows_written: number;
  served_by_region?: string;
  served_by_colo?: string;
  served_by_primary?: boolean;
  timings?: { sql_duration_ms: number };
  total_attempts?: number;
}

declare interface D1Result<T = unknown> {
  results: T[];
  success: boolean;
  error?: string;
  meta: D1Meta & Record<string, any>;
}

declare interface D1ExecResult {
  count: number;
  duration: number;
}

declare interface R2HTTPMetadata {
  contentType?: string;
  contentLanguage?: string;
  contentDisposition?: string;
  contentEncoding?: string;
  cacheControl?: string;
  cacheExpiry?: Date;
}

declare interface R2Conditional {
  etagMatches?: string;
  etagDoesNotMatch?: string;
  uploadedBefore?: Date;
  uploadedAfter?: Date;
  secondsGranularity?: boolean;
}

declare interface R2Range {
  offset?: number;
  length?: number;
  suffix?: number;
}

declare interface R2GetOptions {
  onlyIf?: R2Conditional | Headers;
  range?: R2Range | Headers;
  ssecKey?: ArrayBuffer | string;
}

declare interface R2MultipartOptions {
  httpMetadata?: R2HTTPMetadata | Headers;
  customMetadata?: Record<string, string>;
  storageClass?: string;
  ssecKey?: ArrayBuffer | string;
}

declare interface R2PutOptions extends R2MultipartOptions {
  onlyIf?: R2Conditional | Headers;
  md5?: ArrayBuffer | ArrayBufferView | string;
  sha1?: ArrayBuffer | ArrayBufferView | string;
  sha256?: ArrayBuffer | ArrayBufferView | string;
  sha384?: ArrayBuffer | ArrayBufferView | string;
  sha512?: ArrayBuffer | ArrayBufferView | string;
}

declare interface R2ListOptions {
  prefix?: string;
  limit?: number;
  cursor?: string;
  delimiter?: string;
  startAfter?: string;
  include?: ("httpMetadata" | "customMetadata")[];
}

declare interface R2Objects {
  objects: R2Object[];
  truncated: boolean;
  /** Where the next page starts; absent on the last one. */
  cursor?: string;
  delimitedPrefixes: string[];
}

declare interface R2Bucket {
  /** With \`onlyIf\`, an object whose condition fails comes back without a body. */
  get(key: string, options: R2GetOptions & { onlyIf: R2Conditional | Headers }): Promise<R2ObjectBody | R2Object | null>;
  get(key: string, options?: R2GetOptions): Promise<R2ObjectBody | null>;
  head(key: string): Promise<R2Object | null>;
  /** With \`onlyIf\`, null when the condition fails. */
  put(key: string, value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob | null, options: R2PutOptions & { onlyIf: R2Conditional | Headers }): Promise<R2Object | null>;
  put(key: string, value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob | null, options?: R2PutOptions): Promise<R2Object>;
  createMultipartUpload(key: string, options?: R2MultipartOptions): Promise<R2MultipartUpload>;
  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUpload;
  delete(keys: string | string[]): Promise<void>;
  list(options?: R2ListOptions): Promise<R2Objects>;
}

declare interface R2UploadedPart {
  partNumber: number;
  etag: string;
}

declare interface R2MultipartUpload {
  readonly key: string;
  readonly uploadId: string;
  uploadPart(partNumber: number, value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob, options?: { ssecKey?: ArrayBuffer | string }): Promise<R2UploadedPart>;
  abort(): Promise<void>;
  complete(uploadedParts: R2UploadedPart[]): Promise<R2Object>;
}

declare interface R2Checksums {
  readonly md5?: ArrayBuffer;
  readonly sha1?: ArrayBuffer;
  readonly sha256?: ArrayBuffer;
  readonly sha384?: ArrayBuffer;
  readonly sha512?: ArrayBuffer;
  toJSON(): { md5?: string; sha1?: string; sha256?: string; sha384?: string; sha512?: string };
}

declare interface R2Object {
  readonly key: string;
  readonly version: string;
  readonly size: number;
  readonly etag: string;
  readonly httpEtag: string;
  readonly checksums: R2Checksums;
  readonly uploaded: Date;
  readonly httpMetadata?: R2HTTPMetadata & Record<string, any>;
  readonly customMetadata?: Record<string, string>;
  readonly range?: R2Range;
  readonly storageClass: string;
  readonly ssecKeyMd5?: string;
  /** Sets the object's content type and the like on a response's headers. */
  writeHttpMetadata(headers: Headers): void;
}

declare interface R2ObjectBody extends R2Object {
  readonly body: ReadableStream;
  readonly bodyUsed: boolean;
  arrayBuffer(): Promise<ArrayBuffer>;
  bytes(): Promise<Uint8Array>;
  text(): Promise<string>;
  json<T = any>(): Promise<T>;
  blob(): Promise<Blob>;
}

declare interface QueueMetrics {
  backlogCount: number;
  backlogBytes: number;
  oldestMessageTimestamp?: Date;
}

declare interface QueueSendOptions {
  contentType?: "text" | "bytes" | "json" | "v8";
  delaySeconds?: number;
}

declare interface MessageSendRequest<Body = unknown> {
  body: Body;
  /** One of the types \`send\` takes; any string, so a batch built in a variable fits. */
  contentType?: string;
  delaySeconds?: number;
}

declare interface Queue<T = unknown> {
  /** Answers with the queue's backlog, untyped so it also passes for a \`Promise<void>\`. */
  send(message: T, options?: QueueSendOptions): Promise<any>;
  sendBatch(messages: Iterable<MessageSendRequest<T>>, options?: { delaySeconds?: number }): Promise<any>;
  metrics(): Promise<QueueMetrics>;
}

/** A service or Browser Rendering binding, as the generated Env types it. */
declare interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  [method: string]: any;
}

/** A service binding: its \`fetch\`, and any method the other Worker exports. */
declare interface ServiceBinding extends Fetcher {}

/** Workers AI. */
declare interface Ai {
  run(model: string, inputs: Record<string, any>, options?: Record<string, any>): Promise<any>;
  [method: string]: any;
}

declare interface VectorizeVector {
  id: string;
  values: number[] | Float32Array | Float64Array;
  namespace?: string;
  metadata?: Record<string, any>;
}

declare interface VectorizeQueryOptions {
  topK?: number;
  namespace?: string;
  returnValues?: boolean;
  /** Or "all", "indexed" or "none". */
  returnMetadata?: boolean | string;
  filter?: Record<string, any>;
  [option: string]: any;
}

declare interface VectorizeMatches {
  matches: { id: string; score: number; values?: number[] | Float32Array | Float64Array; namespace?: string; metadata?: Record<string, any> }[];
  count: number;
}

/** A Vectorize index. */
declare interface VectorizeIndex {
  describe(): Promise<any>;
  query(vector: number[] | Float32Array | Float64Array, options?: VectorizeQueryOptions): Promise<VectorizeMatches>;
  queryById(vectorId: string, options?: VectorizeQueryOptions): Promise<VectorizeMatches>;
  insert(vectors: VectorizeVector[]): Promise<any>;
  upsert(vectors: VectorizeVector[]): Promise<any>;
  deleteByIds(ids: string[]): Promise<any>;
  getByIds(ids: string[]): Promise<VectorizeVector[]>;
  [method: string]: any;
}

/** An Analytics Engine dataset. */
declare interface AnalyticsEngineDataset {
  writeDataPoint(point?: { indexes?: (string | ArrayBuffer | null)[]; blobs?: (string | ArrayBuffer | null)[]; doubles?: number[] }): void;
}

/** A Hyperdrive config: connect a database driver with these. */
declare interface Hyperdrive {
  readonly connectionString: string;
  readonly host: string;
  /** For drivers that want an IP address instead of \`host\`. */
  readonly ip: string;
  readonly port: number;
  readonly user: string;
  readonly password: string;
  readonly database: string;
  /** Opens a TCP socket to the database. */
  connect(): any;
}

declare interface WorkflowInstanceCreateOptions<T = unknown> {
  id?: string;
  params?: T;
  retention?: { successRetention?: string | number; errorRetention?: string | number };
  locationHint?: string;
}

declare type WorkflowBatchCreateOptions<T = unknown> =
  | (Omit<WorkflowInstanceCreateOptions<T>, "id"> & { count: number; instances?: never })
  | { instances: WorkflowInstanceCreateOptions<T>[]; count?: never; params?: never; retention?: never; locationHint?: never };

declare interface WorkflowBatchCreateResult {
  created: WorkflowInstance[];
  errors: { index: number; id?: string; code: number; message: string }[];
}

declare interface WorkflowBatchDeleteResult {
  deleted: { id: string }[];
  errors: { id: string; code: number; message: string }[];
}

declare interface Workflow<T = unknown> {
  /** Create a new workflow instance */
  create(options?: WorkflowInstanceCreateOptions<T>): Promise<WorkflowInstance>;
  /** @deprecated Use the object form: this one leaves out an instance it could not create, and doesn't say so */
  createBatch(batch: WorkflowInstanceCreateOptions<T>[]): Promise<WorkflowInstance[]>;
  /** Create up to 100 instances in one call: by count, or from a list of options */
  createBatch(options: WorkflowBatchCreateOptions<T>): Promise<WorkflowBatchCreateResult>;
  /** Delete up to 100 instances and what they stored */
  deleteBatch(instanceIds: string[]): Promise<WorkflowBatchDeleteResult>;
  /** Get an existing workflow instance by ID */
  get(id: string): Promise<WorkflowInstance>;
}

declare interface InstanceStatus {
  status: "queued" | "running" | "paused" | "errored" | "terminated" | "complete" | "waiting" | "waitingForPause" | "rollingBack" | "unknown";
  error?: { name: string; message: string };
  output?: any;
}

declare interface WorkflowInstance {
  id: string;
  status(): Promise<InstanceStatus>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  terminate(options?: { rollback?: boolean }): Promise<void>;
  /** From the start, or from the step named. */
  restart(options?: { from?: { name: string; count?: number; type?: "do" | "sleep" | "waitForEvent" } }): Promise<void>;
  delete(): Promise<void>;
  sendEvent(event: { type: string; payload?: unknown }): Promise<void>;
  /** Follows the instance's events as they happen. */
  subscribe(options?: { cursor?: number; filter?: string[] }): Promise<any>;
}

// ── Worker handler arguments (what the generated worker.ts adapts) ──

declare interface ExecutionContext {
  /** Keeps the worker alive until the promise settles, after the response is sent. */
  waitUntil(promise: Promise<unknown>): void;
  /** On an uncaught exception, forwards the request to the origin instead of failing it. */
  passThroughOnException(): void;
  readonly props: any;
  readonly exports: any;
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
  readonly metadata: { metrics: QueueMetrics };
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
