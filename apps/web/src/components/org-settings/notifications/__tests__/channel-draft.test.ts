import { describe, expect, it } from 'vitest'
import type { ChannelDetails } from '@awaitstep/ir'
import {
  addressChanged,
  changedFields,
  draftFields,
  draftProblems,
  NEW_CHANNEL,
  presetHeaders,
  savedDraft,
} from '../parts/channel-draft'

const saved: ChannelDetails = {
  id: 'c1',
  kind: 'webhook',
  name: 'On-call',
  enabled: true,
  createdByName: null,
  revision: 1,
  unreadable: false,
  target: { host: 'n8n.example.com', headers: [{ name: 'Authorization', savedAt: '2026-12-01' }] },
}

describe('a channel’s form', () => {
  it('leaves a saved header value out, so the server keeps it', () => {
    const { headers, ...rest } = savedDraft(saved)
    const draft = { ...rest, headers: [...headers, { key: 9, name: 'X-Team', value: 'ops' }] }
    expect(changedFields('webhook', draft, saved)).toEqual({
      headers: [{ name: 'Authorization' }, { name: 'X-Team', value: 'ops' }],
    })
    expect(addressChanged(draft, saved.target)).toBe(false)
    expect(draftProblems('webhook', draft, saved.target)).toEqual([])
  })

  it('asks for each header value again when the address changes, on the same host too', () => {
    const draft = { ...savedDraft(saved), url: 'https://n8n.example.com/x' }
    expect(addressChanged(draft, saved.target)).toBe(true)
    expect(draftProblems('webhook', draft, saved.target)).toHaveLength(1)
  })

  it('asks for everything again when what is saved can’t be read', () => {
    const lost = { ...saved, unreadable: true }
    const draft = savedDraft(lost)
    expect(changedFields('webhook', draft, lost)).toEqual({
      url: '',
      headers: [{ name: 'Authorization', value: '' }],
    })
    expect(draftProblems('webhook', draft).map((p) => p.field)).toEqual(['url', 'headers.0.value'])
  })

  it('sends no fields when only the name changed', () => {
    expect(
      changedFields('webhook', { ...savedDraft(saved), name: 'Nights' }, saved),
    ).toBeUndefined()
  })

  it('counts an email address that was typed and never turned into a chip', () => {
    const draft = { ...NEW_CHANNEL, addresses: ['a@acme.test'], addressText: ' b@acme.test ' }
    expect(draftFields('email', draft)).toEqual({ addresses: ['a@acme.test', 'b@acme.test'] })
  })

  it('keeps headers typed by hand when another preset is picked', () => {
    const own = { key: 1, name: 'X-Team', value: 'ops' }
    const headers = presetHeaders('gotify', presetHeaders('ntfy', [own]))
    expect(headers.map((h) => h.name)).toEqual(['X-Gotify-Key', 'X-Team'])
  })

  it('leaves ntfy’s token out while it is empty, and asks for Gotify’s', () => {
    const url = 'https://push.example.com/x'
    const draft = (preset: 'ntfy' | 'gotify') => ({
      ...NEW_CHANNEL,
      name: 'Phone',
      url,
      headers: presetHeaders(preset, []),
    })
    expect(draftFields('webhook', draft('ntfy')).headers?.map((h) => h.name)).not.toContain(
      'Authorization',
    )
    expect(draftProblems('webhook', draft('ntfy'))).toEqual([])
    expect(draftProblems('webhook', draft('gotify'))).toHaveLength(1)
  })
})
