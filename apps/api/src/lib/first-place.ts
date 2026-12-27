import { nanoid } from 'nanoid'
import { availableSlug, slugify, slugSiblingPrefix } from '@awaitstep/ir'
import { isUniqueViolation, type DatabaseAdapter, type FirstPlaceResult } from '@awaitstep/db'
import { organizationCreated, projectCreated } from './extension-hooks.js'

export interface FirstPlaceRequest {
  userId: string
  /** The person's name, cleaned and checked. */
  userName: string
  /** What they call their organization, cleaned and checked. */
  organizationName: string
}

/**
 * Makes what a new person nobody invited starts in, and marks their
 * first-run screens done with it. Once per person: a repeat makes nothing
 * and answers where the first one led. An app that starts people somewhere
 * else passes its own (`createApp`'s `makeFirstPlace`).
 */
export type MakeFirstPlace = (
  db: DatabaseAdapter,
  request: FirstPlaceRequest,
) => Promise<FirstPlaceResult>

const PROJECT_NAME = 'My project'

/** How often a slug someone else took meanwhile is picked again. */
const SLUG_TRIES = 5

/** An organization they own, with a project and its Default workspace. */
export const makeFirstPlace: MakeFirstPlace = async (db, request) => {
  const base = slugify(request.organizationName, 'org')
  for (let attempt = 1; ; attempt++) {
    const taken = new Set(await db.listOrganizationSlugs(slugSiblingPrefix(base)))
    const organizationId = nanoid()
    const projectId = nanoid()
    try {
      const result = await db.createFirstPlace({
        userId: request.userId,
        userName: request.userName,
        memberId: nanoid(),
        organization: {
          id: organizationId,
          name: request.organizationName,
          slug: availableSlug('org', base, (slug) => taken.has(slug)),
        },
        project: {
          id: projectId,
          name: PROJECT_NAME,
          slug: slugify(PROJECT_NAME),
          defaultWorkspaceId: nanoid(),
        },
      })
      if (result.created) {
        const event = { organizationId, userId: request.userId }
        await organizationCreated(db, event)
        await projectCreated(db, { ...event, projectId })
      }
      return result
    } catch (error) {
      if (!isUniqueViolation(error) || attempt === SLUG_TRIES) throw error
    }
  }
}
