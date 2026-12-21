import { guessedBindingUses, type GuessedBindingType } from './guessed-bindings.js'

export type ClientBindingType = GuessedBindingType | 'workflow'

export interface ClientBinding {
  name: string
  type: ClientBindingType
}

/**
 * The bindings the canvas's nodes use without declaring them, found by the
 * same rule a deploy uses (`guessedBindingUses`), so the Bindings panel
 * lists what the deploy will ask for and nothing else.
 */
export function detectBindingsFromNodes(
  nodes: Array<{ data: { irNode: { data: Record<string, unknown> } } }>,
): ClientBinding[] {
  const found = new Map<string, ClientBinding>()
  for (const node of nodes) {
    for (const value of Object.values(node.data.irNode.data)) {
      if (typeof value !== 'string') continue
      for (const binding of guessedBindingUses(value)) {
        const key = `${binding.type}:${binding.name}`
        if (!found.has(key)) found.set(key, binding)
      }
    }
  }
  return [...found.values()]
}
