import { describe, expect, it } from 'vitest'
import type { ArtifactIR, NodeDefinition } from '@awaitstep/ir'
import { collectRequiredEnvVars } from '../lib/env-resolve.js'
import { buildNodeRegistry } from '../lib/node-registry.js'

const discord: NodeDefinition = {
  id: 'discord',
  name: 'Discord',
  version: '1.0.0',
  description: 'Post to Discord',
  category: 'Messaging',
  author: 'awaitstep',
  license: 'Apache-2.0',
  providers: ['cloudflare'],
  configSchema: {
    message: {
      label: 'Message',
      fields: {
        action: {
          type: 'select',
          label: 'Action',
          options: ['Send Webhook Message', 'Send Channel Message'],
        },
        webhookUrl: {
          type: 'secret',
          label: 'Webhook URL',
          envVarName: 'DISCORD_WEBHOOK_URL',
          showWhen: { field: 'action', in: ['Send Webhook Message'] },
        },
        botToken: {
          type: 'secret',
          label: 'Bot Token',
          envVarName: 'DISCORD_BOT_TOKEN',
          showWhen: { field: 'action', in: ['Send Channel Message'] },
        },
      },
    },
  },
  outputSchema: {},
}

const registry = buildNodeRegistry({ definitions: [discord], templates: {} })

function irFor(action: string): ArtifactIR {
  return {
    metadata: {
      name: 'test',
      version: 1,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    nodes: [
      {
        id: 'post',
        type: 'discord',
        name: 'Post',
        position: { x: 0, y: 0 },
        version: '1.0.0',
        provider: 'cloudflare',
        data: { action },
      },
    ],
    edges: [],
    entryNodeId: 'post',
  } as unknown as ArtifactIR
}

describe('required env vars', () => {
  it('asks only for the secrets the chosen action reads', () => {
    expect(collectRequiredEnvVars(irFor('Send Channel Message'), registry)).toEqual([
      'DISCORD_BOT_TOKEN',
    ])
    expect(collectRequiredEnvVars(irFor('Send Webhook Message'), registry)).toEqual([
      'DISCORD_WEBHOOK_URL',
    ])
  })
})
