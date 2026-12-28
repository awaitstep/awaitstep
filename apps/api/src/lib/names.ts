import { stripUnsafeText } from '@awaitstep/ir'

/** The longest name a person may take. */
export const MAX_PERSON_NAME = 255

/** The longest name an organization may take: a project's and a workspace's. */
export const MAX_ORGANIZATION_NAME = 255

/** A name as stored: no controls or direction overrides, trimmed. */
export function cleanName(name: string): string {
  return stripUnsafeText(name).trim()
}

/** Why a person can't be called `name` (as cleaned), or null. */
export function personNameProblem(name: string): string | null {
  if (name === '') return "Your name can't be empty"
  return name.length > MAX_PERSON_NAME ? `Names are at most ${MAX_PERSON_NAME} characters` : null
}

/** Why an organization can't be called `name` (as cleaned), or null: it stands in invitations and other people's lists. */
export function organizationNameProblem(name: string): string | null {
  if (name === '') return "The organization's name can't be empty"
  return name.length > MAX_ORGANIZATION_NAME
    ? `Names are at most ${MAX_ORGANIZATION_NAME} characters`
    : null
}
