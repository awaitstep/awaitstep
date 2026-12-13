import { useId } from 'react'
import { CopyIconButton } from '../ui/copy-icon-button'
import { CodeInput } from '../ui/code-input'
import { Separator } from '../ui/separator'
import { QrCode } from './qr-code'
import { manualKey } from './second-step-format'

interface AuthenticatorFieldsProps {
  /** The link a new authenticator app reads. */
  totpURI: string
  code: string
  onCodeChange: (code: string) => void
  /** Why the last code was refused. */
  error?: string
}

/** A new authenticator app (40c): the QR code, the key to type instead, and the code it shows. */
export function AuthenticatorFields({
  totpURI,
  code,
  onCodeChange,
  error,
}: AuthenticatorFieldsProps) {
  const key = manualKey(totpURI)
  const errorId = useId()

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col items-center gap-3">
        <QrCode value={totpURI} label="QR code for your authenticator app" />
        {key && (
          <div className="flex w-full flex-col gap-1.5">
            <span className="text-center text-xs text-muted-foreground">
              Can’t scan? Enter this key by hand:
            </span>
            <span className="flex items-center gap-2 rounded border border-input bg-card py-1.5 pl-3 pr-1.5">
              <span className="min-w-0 flex-1 overflow-hidden whitespace-nowrap font-mono text-3xs text-foreground">
                {key}
              </span>
              <CopyIconButton value={key.replace(/ /g, '')} label="Key" />
            </span>
          </div>
        )}
      </div>
      <Separator />
      {/* The label sits under the boxes, centred with them; the error takes its place. */}
      <div className="flex flex-col items-center gap-2">
        <CodeInput
          value={code}
          onChange={onCodeChange}
          aria-label="Code from the app"
          aria-describedby={error ? errorId : undefined}
          aria-invalid={error ? true : undefined}
          autoFocus
        />
        {error ? (
          <p id={errorId} role="alert" className="text-xs text-status-error">
            {error}
          </p>
        ) : (
          <p aria-hidden className="text-xs text-muted-foreground">
            Code from the app
          </p>
        )}
      </div>
    </div>
  )
}
