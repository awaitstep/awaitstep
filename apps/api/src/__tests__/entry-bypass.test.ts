import { describe, expect, it } from 'vitest'
import { triggerFetchScaffold, triggerScheduledScaffold } from '@awaitstep/codegen'
import { entryBypassWarnings } from '../lib/workflow-prepare.js'

const http = { inputs: [], http: { method: 'POST' as const } }
const scheduled = { ...http, schedules: ['0 9 * * *'] }
const own = 'export default async () => new Response("hi")\n'

describe('entryBypassWarnings', () => {
  it('says nothing while the entry files call the Trigger node', () => {
    expect(
      entryBypassWarnings(scheduled, [
        { path: 'handlers/fetch.ts', source: triggerFetchScaffold() },
        { path: 'handlers/scheduled.ts', source: triggerScheduledScaffold() },
      ]),
    ).toEqual([])
  })

  it('warns, without refusing, about each entry that answers instead of the node', () => {
    const warnings = entryBypassWarnings(scheduled, [
      { path: 'handlers/fetch.ts', source: own },
      { path: 'handlers/scheduled.ts', source: own },
    ])
    expect(warnings.map((warning) => [warning.path, warning.severity])).toEqual([
      ['handlers/fetch.ts', 'warning'],
      ['handlers/scheduled.ts', 'warning'],
    ])
    expect(warnings[0]!.message).toContain("HTTP settings and input checks don't apply")
  })

  it('warns when fetch.ts only imports the node’s types, which call nothing', () => {
    const typesOnly = `import type { TriggerInputs } from "#awaitstep/trigger"\n${own}`
    expect(
      entryBypassWarnings(http, [{ path: 'handlers/fetch.ts', source: typesOnly }]).map(
        (warning) => warning.path,
      ),
    ).toEqual(['handlers/fetch.ts'])
  })

  it('warns that a project still on handlers.ts answers instead of the node', () => {
    const warnings = entryBypassWarnings(http, [
      { path: 'handlers.ts', source: '// @fetch\nexport async function f() {}' },
    ])
    expect(warnings.map((warning) => warning.path)).toEqual(['handlers.ts'])
    expect(warnings[0]!.message).toContain('Convert it to handler modules')
  })

  it('ignores a scheduled entry while the node has no schedules', () => {
    expect(entryBypassWarnings(http, [{ path: 'handlers/scheduled.ts', source: own }])).toEqual([])
  })
})
