import { REPORT_TOKEN_VAR, REPORT_URL_VAR } from '@awaitstep/ir'

/**
 * Emitted into a workflow's entry: says that a run started, and that it is
 * over and how (it returned, or what it threw). Neither can fail the run.
 * The start isn't waited for (code outside steps runs again on a replay, so
 * an old instance doesn't say it again); the end is, briefly, or the runtime
 * would drop it.
 */
export function runReportHelper(): string {
  return `const AWAITSTEP_REPORT_START_WITHIN_MS = 15 * 60_000;
const AWAITSTEP_REPORT_TIMEOUT_MS = 2_000;
const AWAITSTEP_REPORT_MAX_BYTES = 1_000;

type AwaitstepReport = { instanceId: string } & (
  | { type: "start" }
  | { type: "end"; status: "complete" | "errored"; error?: { name: string; message: string } }
);

function awaitstepReport(env: Env, report: AwaitstepReport): Promise<void> {
  const { ${REPORT_URL_VAR}: url, ${REPORT_TOKEN_VAR}: token } = env as unknown as Record<string, string | undefined>;
  if (!url || !token) return Promise.resolve();
  let body = JSON.stringify(report);
  // Past what the endpoint takes, the status is said without what was thrown.
  if (new TextEncoder().encode(body).length > AWAITSTEP_REPORT_MAX_BYTES) body = JSON.stringify({ ...report, error: undefined });
  return fetch(url, {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body,
    redirect: "manual",
    signal: AbortSignal.timeout(AWAITSTEP_REPORT_TIMEOUT_MS),
  }).then((response) => response.body?.cancel(), () => undefined).catch(() => undefined);
}

function awaitstepThrown(thrown: unknown): { name: string; message: string } {
  // Reading it must not throw in place of what the run threw.
  try {
    const error = thrown as { name?: unknown; message?: unknown } | null | undefined;
    return {
      name: String(error?.name ?? "Error").slice(0, 60),
      message: String(error?.message ?? thrown).slice(0, 300),
    };
  } catch {
    return { name: "Error", message: "The run threw a value that could not be read." };
  }
}

async function awaitstepReported<T>(env: Env, event: { instanceId: string; timestamp: Date }, run: () => Promise<T>): Promise<T> {
  const { instanceId } = event;
  const age = Date.now() - new Date(event.timestamp).getTime();
  const started = age < AWAITSTEP_REPORT_START_WITHIN_MS ? awaitstepReport(env, { type: "start", instanceId }) : undefined;
  let end: AwaitstepReport = { type: "end", instanceId, status: "complete" };
  try {
    return await run();
  } catch (thrown) {
    end = { ...end, status: "errored", error: awaitstepThrown(thrown) };
    throw thrown;
  } finally {
    await Promise.all([started, awaitstepReport(env, end)]);
  }
}
`
}
