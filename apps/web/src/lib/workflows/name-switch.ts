import type { NameSwitchDone, NameSwitchOffer } from '@awaitstep/ir'

/** Whether the line above the editor asks: only while a name would change and nobody chose to keep them. */
export function asksToSwitch(offer: NameSwitchOffer | undefined): offer is NameSwitchOffer & {
  example: { from: string; to: string }
} {
  return !!offer && offer.example !== null && !offer.kept
}

/** Whether the workflow's menu offers the switch: while a name would change, kept or not. */
export function canSwitch(offer: NameSwitchOffer | undefined): boolean {
  return !!offer && offer.example !== null
}

/** What is said once the switch is saved. What to review can be a node or a project file, so it names neither. */
export function switchedLine(done: Pick<NameSwitchDone, 'version' | 'review'>): string {
  const count = done.review.length
  if (count === 0) return `Names switched. Saved as v${done.version}.`
  return `Saved as v${done.version}. ${count} to review.`
}
