import { useInstanceStore } from '../stores/instance-store'
import type { ExtensionSession, ExtensionSessionContext, WebExtension } from './types'

/**
 * Each enabled extension's `session` answer, read in parallel. One that
 * fails says nothing: the page still loads, and the API still refuses what
 * its policy refuses.
 */
export async function readExtensionSessions(
  extensions: readonly WebExtension[],
  context: Omit<ExtensionSessionContext, 'info'>,
  ext: Readonly<Record<string, unknown>>,
): Promise<Record<string, ExtensionSession>> {
  const answers = await Promise.all(
    extensions.map(async (extension) => {
      if (!extension.session) return null
      try {
        const session = await extension.session({ ...context, info: ext[extension.id] })
        return [extension.id, session] as const
      } catch {
        return null
      }
    }),
  )
  return Object.fromEntries(answers.filter((answer) => answer !== null))
}

type Sessions = Readonly<Record<string, ExtensionSession>> | undefined

/** Whether any extension asks the person to add a second step first. */
export function secondStepRequired(sessions: Sessions): boolean {
  return Object.values(sessions ?? {}).some((session) => session.secondStepRequired === true)
}

/** Whether every extension lets the person create an organization. */
export function mayCreateOrg(sessions: Sessions): boolean {
  return Object.values(sessions ?? {}).every((session) => session.mayCreateOrg !== false)
}

/** The extension whose first-run screen is still to do for the person, if any. */
export function setupNeededBy(
  extensions: readonly WebExtension[],
  sessions: Sessions,
): WebExtension | undefined {
  return extensions.find(
    (extension) =>
      extension.slots?.['welcome.setup'] !== undefined &&
      sessions?.[extension.id]?.setupNeeded === true,
  )
}

/** Whether the signed-in person may create an organization on this install. */
export function useMayCreateOrg(): boolean {
  return mayCreateOrg(useInstanceStore((s) => s.sessions))
}
