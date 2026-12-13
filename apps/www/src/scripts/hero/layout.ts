/**
 * Where everything in the hero's scene sits: the workflows (lines of stations, one per step), the
 * planets ships launch from, the moon and the galaxy. Positions are spots on the hero, -1 to 1
 * each way (past 1 to peek in from an edge), so the scene keeps its shape at any size.
 */
import type { Vector3 } from 'three'

export type Kind = 'step' | 'wait' | 'dest'

export interface Gate {
  /** Its place in GATES. */
  index: number
  kind: Kind
  label: string
  at: [number, number]
  /** Whether its label sits above it or below. */
  above: boolean
}

let nextIndex = 0

/**
 * One workflow's steps, in order, ending at its delivery station. Each step is its name and its
 * spot; a `~` before a name marks a wait. Labels sit on the outside: above the steps higher than
 * the workflow's middle, below the others, unless the step says (`true` puts it above).
 */
function workflow(steps: [string, number, number, boolean?][]): Gate[] {
  const middle = steps.reduce((sum, [, , y]) => sum + y, 0) / steps.length
  return steps.map(([label, x, y, up], i) => {
    const wait = label.startsWith('~')
    return {
      index: nextIndex++,
      kind: i === steps.length - 1 ? 'dest' : wait ? 'wait' : 'step',
      label: wait ? label.slice(1) : label,
      at: [x, y],
      above: up ?? y >= middle,
    }
  })
}

// Scattered over the hero: one workflow along the top, one behind the text, one to its right,
// one along the bottom, clear of the buttons. The upper right is left to the moon.
export const WORKFLOWS: Gate[][] = [
  workflow([
    ['fetch_lead', -0.8, 0.7],
    ['enrich', -0.52, 0.8],
    ['~sleep_1d', -0.22, 0.68],
    ['send_followup', 0.08, 0.8],
    ['delivered', 0.4, 0.7],
  ]),
  workflow([
    ['read_cart', 0.26, 0.22],
    ['charge_card', 0.4, -0.08],
    ['~cool_off', 0.54, 0.26],
    ['send_email', 0.68, -0.12],
    ['score_lead', 0.8, 0.18],
    ['delivered', 0.93, -0.04],
  ]),
  workflow([
    ['sync_invoices', -0.86, 0.3],
    ['~retry_window', -0.6, 0.08],
    ['charge_due', -0.34, 0.32],
    ['email_receipt', -0.1, -0.02],
    ['delivered', 0.1, -0.36],
  ]),
  workflow([
    ['resize_image', -0.84, -0.86, true],
    ['upload', -0.58, -0.94, true],
    ['~approval', -0.3, -0.84, true],
    ['publish', 0.02, -0.92, true],
    ['notify', 0.34, -0.72],
    ['delivered', 0.62, -0.84, true],
  ]),
]
export const GATES = WORKFLOWS.flat()
/** Ships join a workflow at one of its first steps. */
export const ENTRIES = 3

export interface Planet {
  at: [number, number]
  /** How far behind the stations it sits. */
  depth: number
  radius: number
  /** The colour token it is painted in. */
  tone: string
  ring?: boolean
}

/** The planets ships launch from. */
export const PLANETS: Planet[] = [
  { at: [-1.02, 0.06], depth: -1.5, radius: 0.5, tone: '--tone-violet', ring: true },
  { at: [-0.12, -0.66], depth: -1, radius: 0.22, tone: '--tone-parallel' },
  { at: [0.64, 0.98], depth: -2, radius: 0.42, tone: '--tone-event' },
  { at: [1.04, -0.5], depth: -1.5, radius: 0.48, tone: '--tone-resend', ring: true },
]

export const MOON = { at: [0.85, 0.62] as [number, number], depth: -9, size: 0.1 }
export const GALAXY = { at: [0.54, -0.06] as [number, number], depth: -16 }

export const CAMERA_Z = 12
export const FOV = 38

/** The visible half-width and half-height of the plane the stations sit on. */
export interface View {
  halfW: number
  halfH: number
}

/** A spot on the hero, in the scene at a depth: further back, the same spot is further out. */
export function toScene(view: View, at: [number, number], depth: number, out: Vector3) {
  const far = (CAMERA_Z - depth) / CAMERA_Z
  return out.set(at[0] * view.halfW * 0.92 * far, at[1] * view.halfH * 0.86 * far, depth)
}
