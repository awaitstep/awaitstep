import { createContext, useContext } from 'react'
import type { ItemHead } from '@awaitstep/ir'

/** The item whose tabs these are; `head` once it has loaded. */
interface ItemTabs {
  workflowId: string
  head: ItemHead | undefined
}

const ItemTabsContext = createContext<ItemTabs | null>(null)

export const ItemTabsProvider = ItemTabsContext.Provider

export function useItemTabs(): ItemTabs {
  const tabs = useContext(ItemTabsContext)
  if (!tabs) throw new Error('An item’s tab rendered outside its page')
  return tabs
}

/**
 * Never deployed: no deployments and no runs either — takedowns before rows
 * were kept deleted them, but their runs stay.
 */
export function neverDeployed(head: Pick<ItemHead, 'deployCount' | 'runCount'>): boolean {
  return head.deployCount === 0 && head.runCount === 0
}
