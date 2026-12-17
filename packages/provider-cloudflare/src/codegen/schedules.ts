import { TRIGGER_RUN_IMPORT } from '@awaitstep/codegen'
import {
  sameSchedule,
  scheduleOf,
  scheduleProblemIn,
  scheduleTriggers,
  zoneOffsets,
  type Schedule,
  type ScheduleEntry,
} from '@awaitstep/ir'
import type { GeneratedFile } from '@awaitstep/codegen'
import { SCHEDULE_RUNTIME_SOURCE } from '../runtime/schedule-source.js'

// Schedules on Cloudflare. A Cron Trigger runs in UTC and hands the worker
// the expression that fired, so an entry in UTC is its own trigger. An entry
// in another timezone gets the UTC triggers that fire whenever it can be due
// (`scheduleTriggers`: at most one between all of them), and the generated
// `scheduled` asks its own clock each time.

export const SCHEDULE_MODULE_PATH = 'awaitstep/schedule.ts'
const SCHEDULE_MODULE_IMPORT = '#awaitstep/schedule'

/** The schedules a deployment config declares, each once. */
export function configSchedules(entries: readonly ScheduleEntry[] | undefined): Schedule[] {
  const schedules: Schedule[] = []
  for (const entry of entries ?? []) {
    const schedule = scheduleOf(entry)
    if (!schedules.some((known) => sameSchedule(known, schedule))) schedules.push(schedule)
  }
  return schedules
}

/** The first thing wrong with the declared schedules, or null. */
export function schedulesProblem(entries: readonly ScheduleEntry[] | undefined): string | null {
  const seen: Schedule[] = []
  for (const entry of entries ?? []) {
    const problem = scheduleProblemIn(entry)
    if (problem) return problem
    const schedule = scheduleOf(entry)
    if (seen.some((known) => sameSchedule(known, schedule))) {
      return `The schedule "${schedule.cron}" is listed twice`
    }
    seen.push(schedule)
  }
  return null
}

const zoned = (schedule: Schedule) => schedule.timezone !== 'UTC'

/** The Cron Triggers that drive these schedules, each once. `now` picks the years the zones are read over. */
export function scheduleCrons(schedules: readonly Schedule[], now?: number): string[] {
  return [...new Set(scheduleTriggers(schedules, now).flat())]
}

/** What runs when a schedule fires and the project has no handler of its own. */
export type DefaultScheduleRun = 'start-workflow' | 'call-function' | 'trigger'

export interface ScheduledEmission {
  /** Module-level code: the schedule table and the function that reads it. */
  helpers: string
  /** Statements at the top of `scheduled(controller, env, ctx)`. */
  body: string
  imports: string[]
  files: GeneratedFile[]
}

/**
 * The generated half of `scheduled`: finds the declared schedules a trigger
 * stands for and runs each through the project's handler (`handler`, an
 * identifier in scope) or, without one, the default for the kind.
 */
export function scheduledEmission(input: {
  schedules: readonly Schedule[]
  handler?: string
  fallback: DefaultScheduleRun
  /**
   * An identifier in scope that each due schedule's run goes through, called with the env, the execution
   * context, the schedule's params and the run: a function that reports its own runs.
   */
  through?: string
  /**
   * Declared schedules something else runs (a legacy annotation naming the same cron): left out of the
   * table, but still counted when the triggers are worked out, as the deploy counts them.
   */
  runElsewhere?: (schedule: Schedule) => boolean
  /** Picks the years the zones are read over, as {@link scheduleTriggers} does; now when unset. */
  now?: number
}): ScheduledEmission | null {
  const declared = scheduleTriggers(input.schedules, input.now)
  const rows = input.schedules.flatMap((schedule, i) =>
    input.runElsewhere?.(schedule) ? [] : [{ schedule, triggers: declared[i]! }],
  )
  if (rows.length === 0) return null
  const hasZoned = rows.some((row) => zoned(row.schedule))
  const table = rows.map(({ schedule, triggers }) => ({
    cron: schedule.cron,
    timezone: schedule.timezone,
    ...(zoned(schedule) && {
      triggers,
      offsets: zoneOffsets(schedule.timezone, input.now),
    }),
    ...(schedule.params !== undefined && { params: schedule.params }),
  }))
  // A schedule can also be named outright, timezone first ("UTC 0 8 * * *"):
  // whatever keeps time for itself fires exactly the one it means.
  const named = 'cron === schedule.timezone + " " + schedule.cron'
  // A schedule in another timezone runs on the first of its triggers that fires in the minute, so two of
  // them firing together run it once, and only when its own clock says it is due.
  const due = hasZoned
    ? `(schedule) =>
    ${named} ||
    (schedule.timezone === "UTC"
      ? schedule.cron === cron
      : awaitstepFirstTrigger(schedule, time) === cron &&
        awaitstepIsDue({ cron: awaitstepParseCron(schedule.cron), timeZone: schedule.timezone }, time))`
    : `(schedule) => ${named} || schedule.cron === cron`
  const zonedHelpers = hasZoned
    ? `

/**
 * The first of a schedule's triggers that fires in this minute. Its triggers were worked out from the
 * offsets its zone kept at deploy: a zone whose rules changed since fires at other times until the
 * next deploy, which is said in the log.
 */
function awaitstepFirstTrigger(schedule: { cron: string; timezone: string; triggers?: string[]; offsets?: number[] }, time: number) {
  const offset = awaitstepOffsetIn(schedule.timezone, time);
  if (schedule.offsets && !schedule.offsets.includes(offset)) {
    console.error(\`The schedule "\${schedule.cron}" in \${schedule.timezone}: the zone's clock is now UTC\${offset >= 0 ? "+" : ""}\${offset / 60}, which it did not keep when this version was deployed. Deploy again so it fires at the right times.\`);
  }
  return (schedule.triggers ?? []).find((trigger) => awaitstepIsDue({ cron: awaitstepParseCron(trigger), timeZone: "UTC" }, time));
}`
    : ''
  const helpers = `const AWAITSTEP_SCHEDULES: { cron: string; timezone: string; triggers?: string[]; offsets?: number[]; params?: unknown }[] = ${JSON.stringify(table, null, 2)};

/** The declared schedules the trigger that fired stands for. */
function awaitstepDueSchedules(cron: string, time: number) {
  return AWAITSTEP_SCHEDULES.filter(${due});
}${zonedHelpers}`

  let run: string
  if (input.handler) {
    run = `${input.handler}({
        cron: schedule.cron,
        scheduledTime: controller.scheduledTime,
        ...(schedule.params !== undefined && { params: schedule.params }),
        env,
        execution: { waitUntil: (promise: Promise<unknown>) => ctx.waitUntil(promise) },
      })`
  } else if (input.fallback === 'trigger') {
    // The Trigger node's run: inputs checked and defaulted, HTTP settings aside.
    run = `awaitstepRunTrigger(env, schedule.params)`
  } else if (input.fallback === 'start-workflow') {
    run = `awaitstepStartWorkflow(env, schedule.params ?? {})`
  } else {
    run = `awaitstepScheduledCall(schedule.params, env, ctx)`
  }
  if (input.through) run = `${input.through}(env, ctx, schedule.params, () => ${run})`
  // Every due schedule gets its turn: one that throws does not stop the rest.
  // What each run gave back is returned: the platform ignores it, a test
  // session shows it as a trigger's answer is shown.
  const body = `    const awaitstepFailures: unknown[] = [];
    const awaitstepRuns: { schedule: string; result: unknown }[] = [];
    for (const schedule of awaitstepDueSchedules(controller.cron, controller.scheduledTime)) {
      try {
        const result: unknown = await ${run};
        awaitstepRuns.push({ schedule: schedule.timezone + " " + schedule.cron, result });
      } catch (error) {
        awaitstepFailures.push(error);
      }
    }
    if (awaitstepFailures.length > 0) throw awaitstepFailures[0];`
  return {
    helpers,
    body,
    imports: [
      ...(hasZoned
        ? [
            `import { isDue as awaitstepIsDue, offsetIn as awaitstepOffsetIn, parseCron as awaitstepParseCron } from "${SCHEDULE_MODULE_IMPORT}";`,
          ]
        : []),
      ...(!input.handler && input.fallback === 'trigger' ? [TRIGGER_RUN_IMPORT] : []),
    ],
    files: hasZoned
      ? [
          {
            path: SCHEDULE_MODULE_PATH,
            source: `// Generated from @awaitstep/ir — do not edit.\n${SCHEDULE_RUNTIME_SOURCE}`,
            role: 'module',
          },
        ]
      : [],
  }
}

/**
 * The `scheduled` member of the entry's default export: the declared
 * schedules first, then the cases of any `@scheduled` annotations.
 */
export function scheduledMember(emission: ScheduledEmission | null, annotationCases = ''): string {
  const parts = [
    ...(emission ? [emission.body] : []),
    ...(annotationCases.length > 0
      ? [`    switch (controller.cron) {\n${annotationCases}\n    }`]
      : []),
    ...(emission ? ['    return awaitstepRuns;'] : []),
  ]
  return `  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<unknown> {
${parts.join('\n')}
  },`
}

/**
 * A function's default schedule run: its own fetch handler, called with the
 * schedule's params as the JSON body. `handlers` names the entry's default
 * export, in scope.
 */
export function scheduledCallHelper(handlers: string, hasFetch: boolean): string {
  if (!hasFetch) {
    return `async function awaitstepScheduledCall(_params: unknown, _env: Env, _ctx: ExecutionContext): Promise<unknown> {
  throw new Error("This function has no fetch handler for its schedule to call");
}`
  }
  return `async function awaitstepScheduledCall(params: unknown, env: Env, ctx: ExecutionContext): Promise<unknown> {
  const request = new Request("https://schedule.invalid/", {
    method: "POST",
    ...(params !== undefined && {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(params),
    }),
  });
  const fetchHandler = ${handlers}.fetch as (request: Request, env: Env, ctx: ExecutionContext) => Response | Promise<Response>;
  const response = await fetchHandler(request, env, ctx);
  if (!response.ok) throw new Error(\`The scheduled call was answered with \${response.status}\`);
  // Its answer, unread: a deployed run ignores it, a test session reads what it can show.
  return response;
}`
}
