import { CloudflareApiError } from './api-error.js'
import type { CloudflareRetention } from './codegen/retention.js'

const CF_API_BASE = 'https://api.cloudflare.com/client/v4'
const REQUEST_TIMEOUT_MS = 30_000

const SAFE_PATH_SEGMENT = /^[a-zA-Z0-9_-]+$/

export interface CFApiConfig {
  accountId: string
  apiToken: string
}

export interface CFInstanceStepAttempt {
  start?: string
  end?: string
  success?: boolean | null
  error?: { name: string; message: string } | null
}

/**
 * One entry of the instance-describe `steps` array, discriminated by `type`:
 * "step"/"rollback" carry attempts + config, "sleep" and "waitForEvent"
 * carry `finished`, "termination" has no name.
 */
export interface CFInstanceStep {
  type: string
  name?: string
  start?: string
  end?: string | null
  success?: boolean | null
  finished?: boolean
  output?: unknown
  error?: { name: string; message: string } | null
  attempts?: CFInstanceStepAttempt[]
}

export interface CFInstanceStatus {
  id: string
  status: string
  output?: unknown
  error?: { name: string; message: string }
  created_on?: string
  modified_on?: string
  queued?: string
  start?: string
  end?: string
  step_count?: number
  steps?: CFInstanceStep[]
}

export interface CFInstanceListItem {
  id: string
  status: string
  created_on: string
  modified_on: string
}

export interface CFListInstancesOptions {
  page?: number
  per_page?: number
  status?: string
}

function validatePathSegment(value: string, name: string): void {
  if (!SAFE_PATH_SEGMENT.test(value)) {
    throw new Error(`Invalid ${name}: must be alphanumeric with hyphens/underscores only`)
  }
}

export class CloudflareAPI {
  private config: CFApiConfig

  constructor(config: CFApiConfig) {
    validatePathSegment(config.accountId, 'accountId')
    this.config = config
  }

  async verifyToken(): Promise<boolean> {
    try {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
      try {
        const res = await fetch(`${CF_API_BASE}/user/tokens/verify`, {
          headers: { Authorization: `Bearer ${this.config.apiToken}` },
          signal: controller.signal,
        })
        if (!res.ok) return false
        const data = (await res.json()) as { result?: { status?: string } }
        return data.result?.status === 'active'
      } finally {
        clearTimeout(timeout)
      }
    } catch {
      return false
    }
  }

  async createInstance(
    workflowName: string,
    params?: unknown,
    instanceId?: string,
    retention?: CloudflareRetention,
  ): Promise<{ id: string }> {
    validatePathSegment(workflowName, 'workflowName')
    if (instanceId) validatePathSegment(instanceId, 'instanceId')

    const body: Record<string, unknown> = {}
    if (params !== undefined) body.params = params
    if (instanceId) body.instance_id = instanceId
    if (retention?.successRetention !== undefined || retention?.errorRetention !== undefined) {
      // REST body uses snake_case: instance_retention.{success,error}_retention
      const instanceRetention: Record<string, unknown> = {}
      if (retention.successRetention !== undefined) {
        instanceRetention.success_retention = retention.successRetention
      }
      if (retention.errorRetention !== undefined) {
        instanceRetention.error_retention = retention.errorRetention
      }
      body.instance_retention = instanceRetention
    }

    const response = await this.request(
      'POST',
      `/accounts/${this.config.accountId}/workflows/${workflowName}/instances`,
      body,
    )
    const result = response.result as { id: string }
    return { id: result.id }
  }

  async getInstanceStatus(workflowName: string, instanceId: string): Promise<CFInstanceStatus> {
    validatePathSegment(workflowName, 'workflowName')
    validatePathSegment(instanceId, 'instanceId')

    const response = await this.request(
      'GET',
      `/accounts/${this.config.accountId}/workflows/${workflowName}/instances/${instanceId}`,
    )
    const result = response.result as CFInstanceStatus
    return {
      id: result.id,
      status: result.status,
      output: result.output,
      error: result.error,
      created_on: result.created_on,
      modified_on: result.modified_on,
      queued: result.queued,
      start: result.start,
      end: result.end,
      step_count: result.step_count,
      steps: result.steps,
    }
  }

  /** Sends an event to an instance: its body is the event's payload. */
  async sendEvent(
    workflowName: string,
    instanceId: string,
    type: string,
    payload?: unknown,
  ): Promise<void> {
    validatePathSegment(workflowName, 'workflowName')
    validatePathSegment(instanceId, 'instanceId')
    validatePathSegment(type, 'type')
    await this.request(
      'POST',
      `/accounts/${this.config.accountId}/workflows/${workflowName}/instances/${instanceId}/events/${type}`,
      payload ?? null,
      { sendNull: true },
    )
  }

  async pauseInstance(workflowName: string, instanceId: string): Promise<void> {
    validatePathSegment(workflowName, 'workflowName')
    validatePathSegment(instanceId, 'instanceId')

    await this.request(
      'PATCH',
      `/accounts/${this.config.accountId}/workflows/${workflowName}/instances/${instanceId}/status`,
      { status: 'pause' },
    )
  }

  async resumeInstance(workflowName: string, instanceId: string): Promise<void> {
    validatePathSegment(workflowName, 'workflowName')
    validatePathSegment(instanceId, 'instanceId')

    await this.request(
      'PATCH',
      `/accounts/${this.config.accountId}/workflows/${workflowName}/instances/${instanceId}/status`,
      { status: 'resume' },
    )
  }

  async terminateInstance(workflowName: string, instanceId: string): Promise<void> {
    validatePathSegment(workflowName, 'workflowName')
    validatePathSegment(instanceId, 'instanceId')

    await this.request(
      'PATCH',
      `/accounts/${this.config.accountId}/workflows/${workflowName}/instances/${instanceId}/status`,
      { status: 'terminate' },
    )
  }

  async listInstances(
    workflowName: string,
    options?: CFListInstancesOptions,
  ): Promise<CFInstanceListItem[]> {
    validatePathSegment(workflowName, 'workflowName')

    const params = new URLSearchParams()
    if (options?.page) params.set('page', String(options.page))
    if (options?.per_page) params.set('per_page', String(options.per_page))
    if (options?.status) params.set('status', options.status)

    const qs = params.toString()
    const path = `/accounts/${this.config.accountId}/workflows/${workflowName}/instances${qs ? `?${qs}` : ''}`
    const response = await this.request('GET', path)
    return response.result as CFInstanceListItem[]
  }

  async getInstanceStatuses(
    workflowName: string,
    instanceIds: string[],
  ): Promise<Map<string, CFInstanceStatus>> {
    const results = new Map<string, CFInstanceStatus>()
    if (instanceIds.length === 0) return results

    const settled = await Promise.allSettled(
      instanceIds.map((id) => this.getInstanceStatus(workflowName, id)),
    )

    for (const result of settled) {
      if (result.status === 'fulfilled') {
        results.set(result.value.id, result.value)
      }
    }

    return results
  }

  async deleteWorker(scriptName: string): Promise<void> {
    validatePathSegment(scriptName, 'scriptName')
    await this.request('DELETE', `/accounts/${this.config.accountId}/workers/scripts/${scriptName}`)
  }

  private async request(
    method: string,
    path: string,
    body?: unknown,
    options: { sendNull?: boolean } = {},
  ): Promise<{ result: unknown; success: boolean }> {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

    try {
      const response = await fetch(`${CF_API_BASE}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.config.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: body || (options.sendNull && body !== undefined) ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      })

      const data = (await response.json().catch((err: unknown) => {
        // A refusal in no words of the API's (an edge's page): its status is what there is.
        if (!response.ok) return { result: null, success: false }
        throw err
      })) as {
        result: unknown
        success: boolean
        errors?: Array<{ message: string; code?: number }>
      }

      if (!data.success) {
        const errorMsg = data.errors?.[0]?.message ?? `CF API error: ${response.status}`
        throw new CloudflareApiError(errorMsg, response.status, data.errors?.[0]?.code)
      }

      return data
    } finally {
      clearTimeout(timeout)
    }
  }
}
