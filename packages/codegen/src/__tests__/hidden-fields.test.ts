import { describe, expect, it } from 'vitest'
import type { ConfigSchema, WorkflowNode } from '@awaitstep/ir'
import { createGenerationContext } from '../context.js'
import { generateCustomNode } from '../graph/generators/custom.js'

const configSchema: ConfigSchema = {
  message: {
    label: 'Message',
    fields: {
      action: { type: 'select', label: 'Action', options: ['Send', 'Update'] },
      text: {
        type: 'string',
        label: 'Text',
        showWhen: { field: 'action', in: ['Send', 'Update'] },
      },
      messageTs: {
        type: 'string',
        label: 'Message Timestamp',
        showWhen: { field: 'action', in: ['Update'] },
      },
    },
  },
}

const template = `export default async function (ctx) {
  return { text: ctx.config.text }
}`

function customNode(data: Record<string, unknown>): WorkflowNode {
  return {
    id: 'post',
    type: 'custom:slack',
    name: 'Post',
    position: { x: 0, y: 0 },
    version: '1.0.0',
    provider: 'cloudflare',
    data: { action: 'Send', text: 'hello', messageTs: '123.456', ...data },
  }
}

function generated(data: Record<string, unknown>): string {
  const ctx = createGenerationContext([{ id: 'post', name: 'Post' }])
  return generateCustomNode(customNode(data), template, ctx, 'workflow', { configSchema })
}

describe('hidden fields in generated code', () => {
  it('hands only the fields that show to the template', () => {
    const code = generated({})
    expect(code).toContain('"action": "Send"')
    expect(code).toContain('"text": "hello"')
    expect(code).not.toContain('messageTs')
  })

  it('hands a field back when its condition holds, with its saved value intact', () => {
    const code = generated({ action: 'Update' })
    expect(code).toContain('"messageTs": "123.456"')
  })
})
