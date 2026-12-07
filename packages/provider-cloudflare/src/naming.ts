const AWAITSTEP_PREFIX = 'awaitstep-'

export function workerName(workflowId: string): string {
  const sanitized = workflowId
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')

  if (!sanitized) {
    throw new Error('workflowId must contain at least one alphanumeric character')
  }

  return `${AWAITSTEP_PREFIX}${sanitized}`
}

/**
 * The Cloudflare Workflow name for an AwaitStep workflow: the same id-based
 * name as its Worker (`awaitstep-<id>`), so two workflows that share a display
 * name never claim one Cloudflare workflow. One rule for deploys and local dev.
 */
export function cloudflareWorkflowName(workflowId: string): string {
  return workerName(workflowId)
}

/** Whether `name` is an AwaitStep Worker's name (the `awaitstep-` prefix). */
export function isAwaitstepWorkerName(name: string): boolean {
  return name.startsWith(AWAITSTEP_PREFIX)
}

export function sanitizedWorkflowName(workflowName: string): string {
  const sanitized = workflowName
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64)

  if (!sanitized || /^[^a-zA-Z0-9_]/.test(sanitized)) {
    return `wf-${sanitized}`.slice(0, 64)
  }

  return sanitized
}

export function workflowClassName(workflowName: string): string {
  const result = workflowName
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .split('_')
    .filter(Boolean)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join('')

  if (!result) {
    throw new Error('workflowName must contain at least one alphanumeric character')
  }

  if (/^\d/.test(result)) {
    return `Workflow${result}`
  }

  return result
}
