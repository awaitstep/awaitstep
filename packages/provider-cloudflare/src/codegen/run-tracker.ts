import { AWAITSTEP_MODULE_DIR, type GeneratedFile } from '@awaitstep/codegen'
import { RUN_TRACKER_MODULE_SOURCES } from '@awaitstep/sdk/runtime-source'
import {
  CALL_REPORTER_SOURCE,
  PLATFORM_READER_SOURCE,
  RUN_STORAGE_SOURCE,
  RUN_TRACKER_OBJECT_SOURCE,
} from '../runtime/run-tracker-source.js'

/**
 * The run tracker's names in a deployed Worker. All three are fixed for good: Cloudflare keeps a Durable
 * Object class by its name, and a Worker's migrations by their tags.
 */
export const RUN_TRACKER_CLASS = 'AwaitstepRunTracker'
export const RUN_TRACKER_BINDING = 'AWAITSTEP_RUN_TRACKER'
export const RUN_TRACKER_MIGRATION_TAG = 'awaitstep-v1'

/**
 * What a run's tracker is named by, beside the run's id. A Worker runs one workflow, so one word does: the
 * workflow's own name would give a run in flight a second tracker when the workflow is renamed.
 */
export const TRACKED_WORKFLOW = 'workflow'

/**
 * Where a Worker that carries the tracker answers the app's signed call to flush a run. Matched at the end of
 * the path, so it is reached through a route that gives the Worker only part of a host.
 */
export const RUN_FLUSH_PATH = '/__awaitstep/flush'

/** Bundle folders: the provider-neutral rules (the SDK's own source) and Cloudflare's half on top of them. */
const RULES_DIR = `${AWAITSTEP_MODULE_DIR}run-tracker/`
const CLOUDFLARE_DIR = `${AWAITSTEP_MODULE_DIR}run-tracker-cloudflare/`

const SDK_HEADER = '// Generated from @awaitstep/sdk — do not edit.\n'
const CLOUDFLARE_HEADER = '// Generated from @awaitstep/provider-cloudflare — do not edit.\n'

/**
 * The modules a Worker with the tracker carries: the journal, the tracker's rules and its Durable Object.
 * Every deployed workflow has them, reporting or not: Cloudflare refuses a deploy that leaves out a class an
 * earlier one created, so the class stays once a Worker has it.
 */
export function runTrackerFiles(): GeneratedFile[] {
  const cloudflare = {
    'run-tracker-object.ts': RUN_TRACKER_OBJECT_SOURCE,
    'platform-reader.ts': PLATFORM_READER_SOURCE,
    'run-storage.ts': RUN_STORAGE_SOURCE,
  }
  return [
    ...Object.entries(RUN_TRACKER_MODULE_SOURCES).map(([file, source]) => ({
      path: `${RULES_DIR}${file}`,
      source: `${SDK_HEADER}${source}`,
      role: 'module' as const,
    })),
    ...Object.entries(cloudflare).map(([file, source]) => ({
      path: `${CLOUDFLARE_DIR}${file}`,
      source: `${CLOUDFLARE_HEADER}${source}`,
      role: 'module' as const,
    })),
  ]
}

/** The entry's import for the tracker's class alone: a Worker that carries the class and reports nowhere. */
export const RUN_TRACKER_CLASS_IMPORT =
  'import { runTracker as awaitstepRunTracker } from "#awaitstep/run-tracker-cloudflare/run-tracker-object";'

/** The entry's imports for the journal and the tracker. */
export const RUN_TRACKER_ENTRY_IMPORTS = [
  'import { journaledHost as awaitstepJournaledHost, journaledRun as awaitstepJournaledRun, RunJournal as AwaitstepRunJournal } from "#awaitstep/run-tracker/index";',
  'import { runTracker as awaitstepRunTracker, trackedHandlers as awaitstepTrackedHandlers, trackerSink as awaitstepTrackerSink } from "#awaitstep/run-tracker-cloudflare/run-tracker-object";',
]

/** The `Env` field of the tracker's binding. */
export const RUN_TRACKER_ENV_FIELD = `  ${RUN_TRACKER_BINDING}: DurableObjectNamespace;`

/**
 * The body of the workflow class's `run` when its runs are journaled: every durable call of the host tells
 * the run's tracker, and so do the run's start and its end, either way. Nothing the journal does can fail
 * the run. \`event\` is the event the run is given, built inside the journaled run so a payload its check
 * refuses ends the run as failed in the journal too.
 */
export function journaledRunBody(event = 'workflowEvent'): string {
  return `    const journal = new AwaitstepRunJournal(
      awaitstepTrackerSink(this.env.${RUN_TRACKER_BINDING}),
      { workflow: ${JSON.stringify(TRACKED_WORKFLOW)}, runId: workflowEvent.instanceId, createdAt: new Date(workflowEvent.timestamp).getTime() },
      (promise) => this.ctx.waitUntil(promise),
    );
    const host = awaitstepJournaledHost(createAwaitstepHost(hostStep, this.env, workflowEvent.instanceId), journal);
    return awaitstepJournaledRun(journal, async () => workflow.run(createWorkflowContext({ env: this.env, event: ${event}, host })));`
}

/** The tracker's class, exported by the entry under the name the Worker's config binds. */
export const RUN_TRACKER_CLASS_EXPORT = `export const ${RUN_TRACKER_CLASS} = awaitstepRunTracker<Env>();`

/**
 * The entry's handlers with the tracker's part: the signed flush route ahead of the Worker's own \`fetch\`, and
 * every run a handler starts told to its tracker.
 */
export function trackedDefaultExport(handlers: string): string {
  return `export default awaitstepTrackedHandlers(${handlers}, ${JSON.stringify(TRACKED_WORKFLOW)});`
}

/** The rules a function's call reports follow: the SDK's own modules, and none of the tracker's. */
const CALL_REPORT_RULES = ['call-report.ts', 'signing.ts', 'wire.ts']

/**
 * The modules a function that reports its own calls carries: the report's rules and Cloudflare's reporter.
 * No Durable Object: a call is over when it is reported, so there is nothing to keep between requests.
 */
export function callReporterFiles(): GeneratedFile[] {
  return [
    ...CALL_REPORT_RULES.map((file) => ({
      path: `${RULES_DIR}${file}`,
      source: `${SDK_HEADER}${RUN_TRACKER_MODULE_SOURCES[file]!}`,
      role: 'module' as const,
    })),
    {
      path: `${CLOUDFLARE_DIR}call-reporter.ts`,
      source: `${CLOUDFLARE_HEADER}${CALL_REPORTER_SOURCE}`,
      role: 'module' as const,
    },
  ]
}

/** The names a reporting function's entry calls the reporter by. */
export const REPORTED_HANDLERS = 'awaitstepReportedHandlers'
export const REPORTED_SCHEDULE = 'awaitstepReportedSchedule'

/** The entry's import for the reporter. */
export const CALL_REPORTER_ENTRY_IMPORT = `import { reportedHandlers as ${REPORTED_HANDLERS}, reportedSchedule as ${REPORTED_SCHEDULE} } from "#awaitstep/run-tracker-cloudflare/call-reporter";`
