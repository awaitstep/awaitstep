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

/**
 * The AwaitStep Worker a name points at, written as `workerName` writes it
 * (`AwaitStep-AbC` → `awaitstep-abc`), or null when it is not one: no
 * `awaitstep-` prefix, in any case, or nothing after it.
 */
export function awaitstepWorkerName(name: string): string | null {
  const trimmed = name.trim()
  if (trimmed.slice(0, AWAITSTEP_PREFIX.length).toLowerCase() !== AWAITSTEP_PREFIX) return null
  const id = trimmed.slice(AWAITSTEP_PREFIX.length)
  return /[a-z0-9]/i.test(id) ? workerName(id) : null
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
