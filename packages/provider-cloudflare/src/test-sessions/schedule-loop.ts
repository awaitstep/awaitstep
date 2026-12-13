import type { TestScheduleFire } from '@awaitstep/codegen'
import { TEST_SESSION_SCHEDULE_DIR } from '@awaitstep/ir'

// A test session's schedules. `wrangler dev` never fires crons itself, but it
// runs the worker's `scheduled` handler for one request to
// `/cdn-cgi/local/scheduled?cron=…&time=…`. A small loop beside it makes that
// request at each fire time. The times come worked out (cron and timezone
// already read), so the loop parses nothing.

/** Where a session's loop, its fire times and its current Start are written, inside its workspace. */
export const SCHEDULE_DIR = TEST_SESSION_SCHEDULE_DIR
export const SCHEDULE_LOOP_PATH = `${SCHEDULE_DIR}/loop.mjs`
export const SCHEDULE_FIRES_PATH = `${SCHEDULE_DIR}/fires.json`
/**
 * The id of the Start whose loop may fire. Each Start writes its own; Stop
 * empties it. A loop that finds another id (two Starts at once, a Stop that
 * missed it) ends before it fires again, so at most one loop fires.
 */
export const SCHEDULE_CURRENT_PATH = `${SCHEDULE_DIR}/current`

/** The loop's command-line arguments after its path. */
export function scheduleLoopArgs(input: {
  host: string
  port: number
  generation: string
  withParent?: boolean
}): string[] {
  return [
    SCHEDULE_FIRES_PATH,
    SCHEDULE_CURRENT_PATH,
    input.generation,
    `http://${input.host}:${input.port}`,
    ...(input.withParent ? ['--with-parent'] : []),
  ]
}

/** One fire as the loop reads it: when, and the name that picks the schedule. */
export interface ScheduleLoopFire {
  at: number
  /**
   * The schedule named outright, timezone first (`Europe/Berlin 0 9 * * *`):
   * the generated `scheduled` runs exactly that one, with its params.
   */
  name: string
}

/** The fires as the loop reads them, oldest first. */
export function scheduleLoopFires(fires: readonly TestScheduleFire[]): ScheduleLoopFire[] {
  return fires
    .map((fire) => ({ at: fire.at, name: `${fire.timezone} ${fire.cron}` }))
    .sort((a, b) => a.at - b.at)
}

/** How late a fire may still go out: one missed while the host slept is skipped, as the platform would. */
export const SCHEDULE_LATE_MS = 60_000

/**
 * The loop, run with `node <loop> <fires> <current> <generation> <origin>
 * [--with-parent]`. It fires only while `<current>` holds its generation.
 * With `--with-parent` it ends when its stdin closes, so it never outlives
 * the process that started it. Each fire goes out without waiting for the
 * last, as the platform runs each cron invocation on its own.
 */
export const SCHEDULE_LOOP_SOURCE = `import { readFile } from "node:fs/promises";

const [firesPath, currentPath, generation, origin, ...flags] = process.argv.slice(2);
if (flags.includes("--with-parent")) {
  process.stdin.on("close", () => process.exit(0));
  process.stdin.on("end", () => process.exit(0));
  process.stdin.resume();
}
let fires;
try {
  fires = JSON.parse(await readFile(firesPath, "utf8"));
} catch {
  console.error("Schedules could not start: their times could not be read.");
  process.exit(1);
}
const LATE_MS = ${SCHEDULE_LATE_MS};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const current = () => readFile(currentPath, "utf8").then((text) => text.trim() === generation, () => false);
const pending = [];

async function fire(entry) {
  const query = new URLSearchParams({ cron: entry.name, time: String(entry.at) });
  try {
    const response = await fetch(origin + "/cdn-cgi/local/scheduled?" + query);
    await response.text();
    // The worker reports each run it makes, and the error a run ends with
    // (a 500). Anything else never reached the schedule: said here.
    if (!response.ok && response.status !== 500) {
      console.error("Schedule " + entry.name + " could not run (" + response.status + ")");
    }
  } catch (error) {
    console.error("Schedule " + entry.name + " could not run: " + (error?.message ?? error));
  }
}

for (const entry of fires) {
  // Short naps: a timer the host's sleep stretched wakes within a minute,
  // and a loop that is no longer current ends within one.
  while (Date.now() < entry.at) {
    if (!(await current())) process.exit(0);
    await sleep(Math.min(entry.at - Date.now(), 30_000));
  }
  if (!(await current())) process.exit(0);
  if (Date.now() - entry.at > LATE_MS) continue;
  pending.push(fire(entry));
}
await Promise.all(pending);
process.exit(0);
`
