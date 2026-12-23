import { sanitizeIdentifier } from '@awaitstep/codegen'
import { basename, dirname } from './file-tree'

/** A step name as a lowercase file stem: `Notify ops` → `notify_ops`. */
export function stepFileStem(name: string): string {
  return (sanitizeIdentifier(name.trim()) || 'new_step').toLowerCase()
}

/** The shown names of step files, and every file name a new label must not repeat. */
export interface StepFileNames {
  /** Path → the file name shown for it. */
  labels: ReadonlyMap<string, string>
  /** Path → the step's own name, for steps whose name no other step has. */
  stepNames: ReadonlyMap<string, string>
  /** Lowercase: the labels, the steps' real file names, and the reserved names. */
  taken: ReadonlySet<string>
}

function freeLabel(stem: string, isFree: (label: string) => boolean): string {
  let label = `${stem}.ts`
  for (let suffix = 2; !isFree(label); suffix++) label = `${stem}_${suffix}.ts`
  return label
}

/**
 * The names Code shows for step files: the step's name (`Charge card` →
 * `charge_card.ts`) instead of its id. Display only: the file's path, its
 * drafts and every save still use `steps/<id>.ts`.
 *
 * Every shown path is one file's, so quick open can map it back: steps whose
 * names format alike get `_2`, `_3`, … in the order given, and no step shows
 * under another step's real file name (generated imports and problems name
 * that file) or a `reserved` one (a file stored in the folder).
 */
export function stepFileLabels(
  steps: readonly { path: string; name: string }[],
  reserved: Iterable<string> = [],
): StepFileNames {
  const used = new Set([...reserved].map((name) => name.toLowerCase()))
  const realOwner = new Map(steps.map((step) => [basename(step.path).toLowerCase(), step.path]))
  const labels = new Map<string, string>()
  for (const { path, name } of steps) {
    const label = freeLabel(
      stepFileStem(name),
      (candidate) => !used.has(candidate) && (realOwner.get(candidate) ?? path) === path,
    )
    used.add(label)
    labels.set(path, label)
  }
  const nameCounts = new Map<string, number>()
  for (const { name } of steps) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1)
  const stepNames = new Map(
    steps.filter((s) => s.name.trim() && nameCounts.get(s.name) === 1).map((s) => [s.path, s.name]),
  )
  return { labels, stepNames, taken: new Set([...used, ...realOwner.keys()]) }
}

/** How a file is named on screen: a step file by its step's name, any other by its own. */
export interface FileLabels {
  /** The file name: `charge_card.ts` for `steps/s5_e3awb3ue6.ts`. */
  name(path: string): string
  /**
   * What a list or tab calls the file: `Charge card` for a step's own file,
   * the file name for any other, and for steps that share a name.
   */
  title(path: string): string
  /** The whole path: `steps/charge_card.ts`. */
  path(path: string): string
  /** Lowercase file names a new step's label must not repeat. */
  taken: ReadonlySet<string>
}

export function fileLabels({ labels, stepNames, taken }: StepFileNames): FileLabels {
  return {
    title: (path) => stepNames.get(path) ?? labels.get(path) ?? basename(path),
    taken,
    name: (path) => labels.get(path) ?? basename(path),
    path: (path) => {
      const label = labels.get(path)
      if (label === undefined) return path
      const dir = dirname(path)
      return dir ? `${dir}/${label}` : label
    },
  }
}

export const PLAIN_FILE_LABELS: FileLabels = fileLabels({
  labels: new Map(),
  stepNames: new Map(),
  taken: new Set(),
})

/**
 * The file name a new step shows under: it is added after the steps there
 * now. Its own id's file name (`newPath`) is the one taken name it may use.
 */
export function newStepFileLabel(name: string, newPath: string, labels: FileLabels): string {
  const own = basename(newPath).toLowerCase()
  return freeLabel(stepFileStem(name), (label) => label === own || !labels.taken.has(label))
}
