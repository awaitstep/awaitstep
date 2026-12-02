import { REPORT_TOKEN_VAR, REPORT_URL_VAR } from '@awaitstep/ir'

/**
 * Emitted into a workflow's entry: says that a run started and that it is
 * over, and nothing else of it. Neither can fail the run. The start isn't
 * waited for (code outside steps runs again on a replay, so an old instance
 * doesn't say it again); the end is, briefly, or the runtime would drop it.
 */
export function runReportHelper(): string {
  return `const AWAITSTEP_REPORT_START_WITHIN_MS = 15 * 60_000;
const AWAITSTEP_REPORT_TIMEOUT_MS = 2_000;

function awaitstepReport(env: Env, type: "start" | "end", instanceId: string): Promise<void> {
  const { ${REPORT_URL_VAR}: url, ${REPORT_TOKEN_VAR}: token } = env as unknown as Record<string, string | undefined>;
  if (!url || !token) return Promise.resolve();
  return fetch(url, {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ type, instanceId }),
    redirect: "manual",
    signal: AbortSignal.timeout(AWAITSTEP_REPORT_TIMEOUT_MS),
  }).then((response) => response.body?.cancel(), () => undefined).catch(() => undefined);
}

async function awaitstepReported<T>(env: Env, event: { instanceId: string; timestamp: Date }, run: () => Promise<T>): Promise<T> {
  const age = Date.now() - new Date(event.timestamp).getTime();
  const started = age < AWAITSTEP_REPORT_START_WITHIN_MS ? awaitstepReport(env, "start", event.instanceId) : undefined;
  try {
    return await run();
  } finally {
    await Promise.all([started, awaitstepReport(env, "end", event.instanceId)]);
  }
}
`
}
