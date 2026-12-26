import type { MouseEvent } from 'react'
import { Maximize2, SlidersHorizontal, Trash2, X } from 'lucide-react'
import { handlerSuppliesParams, projectHandlerModules } from '@awaitstep/ir'
import { useSwitchView } from '../../hooks/use-switch-view'
import { TRIGGER_VISUALS } from '../../lib/node-icon-map'
import { TRIGGER_NODE_ID } from '../../lib/trigger/trigger-view'
import { useIdeStore } from '../../stores/ide-store'
import { useWorkflowStore } from '../../stores/workflow-store'
import { ActionButton, Field, FileLink } from '../ide/inspector-parts'
import { useNodeEdit } from '../ide/node-edit-context'
import { useStepSync } from '../ide/step-sync-context'
import { recordTrigger } from './code-trigger-entry'

/**
 * The selected Trigger node in Code's canvas preview, as a step's inspector
 * is: how runs start, its entry files, and Settings, Edit on canvas and
 * Remove. Remove is a pending edit, written with Save.
 */
export function TriggerInspector() {
  const trigger = useWorkflowStore((s) => s.trigger)
  const edit = useNodeEdit()
  const { workflowId, linkVersion, projectPaths } = useStepSync()
  const switchView = useSwitchView(workflowId)

  if (!trigger) return null

  const schedules = trigger.schedules ?? []
  // The project's own entry files; one not stored yet is written at Save.
  const modules = projectHandlerModules([...projectPaths].map((path) => ({ path })))
  const entries = [modules.fetch, schedules.length > 0 ? modules.scheduled : undefined].filter(
    (path): path is string => path !== undefined,
  )
  const readOnlyReason =
    edit && !edit.canEdit
      ? (edit.readOnlyReason ?? 'You can view this workflow but not edit it.')
      : null

  function handleClose() {
    useIdeStore.getState().selectNode(null)
  }

  function handleToggleSettings(event: MouseEvent<HTMLButtonElement>) {
    useIdeStore.getState().toggleTriggerSettings(event.currentTarget, 'bottom')
  }

  function handleEditOnCanvas() {
    void switchView('canvas', { version: linkVersion, node: TRIGGER_NODE_ID })
  }

  function handleRemove() {
    recordTrigger(edit, null)
  }

  return (
    <section
      aria-label="Trigger details"
      className="max-h-[55%] shrink-0 overflow-auto border-b border-border bg-card"
    >
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded ${TRIGGER_VISUALS.accent}`}
            aria-hidden
          >
            {TRIGGER_VISUALS.icon}
          </span>
          <h3 className="min-w-0 truncate text-xs font-semibold text-foreground">Trigger</h3>
          <span className="shrink-0 text-2xs text-muted-foreground">how runs start</span>
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close trigger details"
          title="Close trigger details"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 gap-y-1.5 px-3 py-2.5 text-xs">
        <Field label="HTTP">{trigger.http ? trigger.http.method : 'Off'}</Field>
        <Field label="Inputs">
          {trigger.inputs.length === 0 ? (
            <span className="text-muted-foreground">None</span>
          ) : (
            <span className="font-mono text-2xs">
              {trigger.inputs.map((input) => input.name).join(', ')}
            </span>
          )}
        </Field>
        <Field label="Schedules">
          {schedules.length === 0 ? (
            <span className="text-muted-foreground">None</span>
          ) : (
            <ul className="space-y-0.5 font-mono text-2xs">
              {schedules.map((schedule, index) => (
                <li key={index}>
                  {typeof schedule === 'string' ? schedule : schedule.cron}
                  {handlerSuppliesParams(schedule) && (
                    <span className="font-sans text-muted-foreground">
                      {' '}
                      · inputs from the handler
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Field>
        <Field label="Files">
          {entries.length === 0 ? (
            <span className="text-muted-foreground">Written when you save</span>
          ) : (
            <ul className="space-y-0.5">
              {entries.map((path) => (
                <li key={path}>
                  <FileLink path={path} />
                </li>
              ))}
            </ul>
          )}
        </Field>
      </dl>
      <div className="flex flex-wrap gap-2 px-3 pb-2.5">
        <ActionButton
          icon={<SlidersHorizontal className="h-3 w-3" />}
          onClick={handleToggleSettings}
          title="HTTP, inputs and schedules"
        >
          Settings
        </ActionButton>
        <ActionButton
          icon={<Maximize2 className="h-3 w-3" />}
          onClick={handleEditOnCanvas}
          title="Open the canvas on the Trigger node"
        >
          Edit on canvas
        </ActionButton>
        {edit?.saveTrigger && (
          <ActionButton
            icon={<Trash2 className="h-3 w-3" />}
            onClick={handleRemove}
            disabled={readOnlyReason !== null}
            title={readOnlyReason ?? 'Remove the Trigger node. Runs start the default way.'}
          >
            Remove
          </ActionButton>
        )}
      </div>
    </section>
  )
}
