import { useState } from 'react'
import { useStartAuthenticator, useTurnOnAuthenticator } from '../../data/dashboard/second-step'
import { cleanCode, looksLikeCode } from './second-step-format'
import { failureText } from '../../lib/action-toast'

/**
 * Turning an authenticator app on, as both the first-run screens and Account
 * do it: start (the QR code), a code from the app, then the recovery codes.
 */
export function useAuthenticatorFlow() {
  const start = useStartAuthenticator()
  const turnOn = useTurnOnAuthenticator()
  const [code, setCode] = useState('')
  const [saved, setSaved] = useState(false)

  function begin(onStarted?: () => void) {
    turnOn.reset()
    setCode('')
    setSaved(false)
    start.mutate(undefined, { onSuccess: onStarted })
  }

  function changeCode(value: string) {
    turnOn.reset()
    setCode(value)
  }

  function submit() {
    if (!looksLikeCode(code) || turnOn.isPending) return
    turnOn.mutate(cleanCode(code))
  }

  return {
    setup: start.data,
    starting: start.isPending,
    /** The app is on: what is left is keeping the recovery codes. */
    on: turnOn.isSuccess,
    code,
    changeCode,
    canSubmit: looksLikeCode(code),
    submitting: turnOn.isPending,
    codeError: failureText(turnOn.error, 'Couldn’t check the code. Try again.'),
    submit,
    saved,
    setSaved,
    begin,
  }
}

export type AuthenticatorFlow = ReturnType<typeof useAuthenticatorFlow>
