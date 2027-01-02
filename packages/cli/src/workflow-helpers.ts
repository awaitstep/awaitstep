/**
 * The helpers a workflow file is written with. The CLI reads that file and
 * never runs it, so these only have to exist for an editor and for a program
 * that does import the file: each gives back what it was given, as plain data.
 *
 * Their types here take any input. The CLI writes sharper ones, knowing each
 * installed node's inputs, under `.awaitstep/types/` (`awaitstep types`).
 */
export interface WorkflowFlowNode {
  readonly id: string
  readonly type: string
  readonly settings: Record<string, unknown>
  readonly paths?: unknown
  readonly options?: Record<string, unknown>
}
export interface WorkflowFlowEnd {
  readonly end: true
}
export type WorkflowFlow = readonly (WorkflowFlowNode | WorkflowFlowEnd)[]
type Settings = { name: string } & Record<string, unknown>
type Paths = Readonly<Record<string, WorkflowFlow>> | readonly WorkflowFlow[]

const plain =
  (type: string) =>
  (id: string, settings: Settings, options?: Record<string, unknown>): WorkflowFlowNode => ({
    id,
    type,
    settings,
    ...(options && { options }),
  })

const opening =
  (type: string) =>
  (
    id: string,
    settings: Settings,
    paths?: Paths,
    options?: Record<string, unknown>,
  ): WorkflowFlowNode => ({
    id,
    type,
    settings,
    ...(paths && { paths }),
    ...(options && { options }),
  })

export const step = plain('step')
export const sleep = plain('sleep')
export const sleepUntil = plain('sleep_until')
export const httpRequest = plain('http_request')
export const breakLoop = plain('break')
export const subWorkflow = plain('sub_workflow')
export const subScript = plain('sub_script')
export const branch = opening('branch')
export const parallel = opening('parallel')
export const waitForEvent = opening('wait_for_event')
export const tryCatch = opening('try_catch')
export const loop = opening('loop')

/** A node of an installed kind: `node('slack', 'tell_team', { … })`. */
export const node = (
  type: string,
  id: string,
  settings: Settings,
  options?: Record<string, unknown>,
): WorkflowFlowNode => plain(type)(id, settings, options)

/** Ends a path: nothing written after the paths around it follows on from here. */
export const end = (): WorkflowFlowEnd => ({ end: true })

/** The workflow: its settings, and its nodes in the order they run. */
export const defineWorkflow = <Workflow extends { name: string }>(workflow: Workflow): Workflow =>
  workflow
