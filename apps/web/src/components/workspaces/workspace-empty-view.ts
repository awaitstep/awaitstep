export type EmptyView = 'workspace' | null

/** Nothing built yet in a workspace: its counts say so, without the item lists. */
export function emptyViewFor(facts: { workflows: number; functions: number }): EmptyView {
  return facts.workflows > 0 || facts.functions > 0 ? null : 'workspace'
}
