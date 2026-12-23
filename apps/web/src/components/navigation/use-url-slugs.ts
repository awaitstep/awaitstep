import { useParams } from '@tanstack/react-router'
import type { ScopeSlugs } from '../../types/dashboard/scope'

/**
 * The place the URL names. While that place is looked up the frame still shows
 * the last one, so "already here" is judged by this and not by what is shown.
 */
export function useUrlSlugs(): Partial<ScopeSlugs> {
  const { org, project, workspace } = useParams({ strict: false }) as Partial<ScopeSlugs>
  return { org, project, workspace }
}
