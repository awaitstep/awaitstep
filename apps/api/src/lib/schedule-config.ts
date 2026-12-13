import { migrateArtifact, type ScheduleEntry } from '@awaitstep/ir'

/**
 * The deploy config with the provider's schedule setting set to the
 * workflow's schedules: a value saved in the deploy settings before schedules
 * moved to the Trigger node is replaced, so nothing fires that the canvas
 * doesn't show. A provider without that setting keeps its config as it is.
 */
export function withTriggerSchedules(
  config: unknown,
  adapter: { capabilities?: { scheduleConfigKey?: string } | undefined },
  schedules: readonly ScheduleEntry[],
): unknown {
  const key = adapter.capabilities?.scheduleConfigKey
  if (!key || config === null || typeof config !== 'object' || Array.isArray(config)) {
    return config
  }
  const { [key]: _saved, ...rest } = config as Record<string, unknown>
  return schedules.length > 0 ? { ...rest, [key]: [...schedules] } : rest
}

/** The schedules a stored version's Trigger node declares; none without a trigger. */
export function triggerSchedulesFromIr(irText: string | undefined): ScheduleEntry[] {
  if (!irText) return []
  try {
    const doc = migrateArtifact(JSON.parse(irText)) as { trigger?: { schedules?: unknown } }
    const schedules = doc.trigger?.schedules
    return Array.isArray(schedules) ? (schedules as ScheduleEntry[]) : []
  } catch {
    return []
  }
}
