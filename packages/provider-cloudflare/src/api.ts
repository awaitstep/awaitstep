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

/** A queue as the list names it, with what consumes it. */
export interface CFQueue {
  queue_id: string
  queue_name: string
  consumers?: Array<{
    consumer_id?: string
    type?: string
    /** The consuming Worker's name; older consumers carry it as `service`. */
    script?: string
    service?: string
  }>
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

  /**
   * Deletes a Workflow and, as Cloudflare documents for `wrangler workflows delete`, its instances.
   * Deleting the Worker alone leaves the Workflow there, inactive, with whatever its instances hold.
   */
  async deleteWorkflow(workflowName: string): Promise<void> {
    validatePathSegment(workflowName, 'workflowName')
    await this.request('DELETE', `/accounts/${this.config.accountId}/workflows/${workflowName}`)
  }

  /** One page of the account's queues, each with its consumers; an empty page is past the end. */
  async listQueues(page: number): Promise<CFQueue[]> {
    const data = await this.request(
      'GET',
      `/accounts/${this.config.accountId}/queues?page=${Math.trunc(page)}`,
    )
    return Array.isArray(data.result) ? (data.result as CFQueue[]) : []
  }

  async deleteQueueConsumer(queueId: string, consumerId: string): Promise<void> {
    validatePathSegment(queueId, 'queueId')
    validatePathSegment(consumerId, 'consumerId')
    await this.request(
      'DELETE',
      `/accounts/${this.config.accountId}/queues/${queueId}/consumers/${consumerId}`,
    )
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
