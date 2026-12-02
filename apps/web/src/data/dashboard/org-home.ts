import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { dashboardApi } from '../../lib/dashboard-api'
import type { ActivityItem } from '../../types/dashboard/activity'
import { toHomeProject } from './api/pickers'
import { toFailingItem } from './api/runs'
import { dashKeys } from './keys'
import type { FailingNowSummary } from './runs'

/** The org home's tiles and Recent activity, in one request. */
export interface OrgHomeSummary {
  projects: number
  deployed: number
  failing: FailingNowSummary
  activity: ActivityItem[]
}

export function useOrgHomeSummary(org: string) {
  return useQuery({
    queryKey: dashKeys.homeSummary(org),
    queryFn: async (): Promise<OrgHomeSummary> => {
      const summary = await dashboardApi.getOrgHomeSummary(org)
      return {
        ...summary,
        failing: {
          count: summary.failing.count,
          first: summary.failing.first ? toFailingItem(summary.failing.first) : null,
        },
      }
    },
  })
}

/** The org home's cards, a page at a time; the old ones stay while a search loads. */
export function useHomeProjects(org: string, search: string, recent: string[]) {
  return useInfiniteQuery({
    queryKey: dashKeys.homeProjects(org, search, recent),
    queryFn: ({ pageParam }) =>
      dashboardApi.listHomeProjects(org, { search, recent, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    select: (data) => data.pages.flatMap((page) => page.data.map(toHomeProject)),
    placeholderData: keepPreviousData,
  })
}
