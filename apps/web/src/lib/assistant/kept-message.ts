import type { AssistantMention } from '@awaitstep/ir'
import { useAuthStore } from '../../stores/auth-store'
import { tabStorage } from '../../stores/ssr-safe-storage'

/** A message being typed, kept in this tab until it was taken. */
export interface KeptMessage {
  text: string
  picked: AssistantMention[]
}

/** Where it is kept: apart for each person, as a tab may outlive who was signed in, and each workflow. */
export function messageKey(org: string, workflowId?: string): string {
  const person = useAuthStore.getState().user?.id ?? ''
  return ['awaitstep-message', person, org, ...(workflowId ? [workflowId] : [])].join(':')
}

export function readMessage(key: string): KeptMessage {
  try {
    const kept = JSON.parse(tabStorage().getItem(key) ?? 'null') as KeptMessage | null
    if (kept) return kept
  } catch {
    // Not ours, or cut short: nothing was typed.
  }
  return { text: '', picked: [] }
}

export function keepMessage(key: string, message: KeptMessage): void {
  if (message.text === '') tabStorage().removeItem(key)
  else tabStorage().setItem(key, JSON.stringify(message))
}

/** It was taken: what was typed since stays. */
export function forgetMessage(key: string, sent: string): void {
  if (readMessage(key).text.trim() === sent) tabStorage().removeItem(key)
}
