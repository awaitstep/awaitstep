import { downloadTextFile } from '../../lib/download-file'
import { Button } from '../ui/button'
import { CheckboxCard } from '../ui/choice-card'
import { useCopyStatus } from '../ui/use-copy-status'
import { recoveryCodesText } from './second-step-format'

const COPY_LABEL = { idle: 'Copy all', copied: 'Copied', failed: 'Couldn’t copy' } as const

interface RecoveryCodesProps {
  codes: readonly string[]
  /** "I have saved them" is ticked; the caller holds its way on until it is. */
  saved: boolean
  onSavedChange: (saved: boolean) => void
}

/** The recovery codes (40e), shown once: copy or download them, then say they are saved. */
export function RecoveryCodes({ codes, saved, onSavedChange }: RecoveryCodesProps) {
  const text = recoveryCodesText(codes)
  const copy = useCopyStatus(text)

  function handleCopy() {
    void copy.copy()
  }

  function handleDownload() {
    downloadTextFile('awaitstep-recovery-codes.txt', text, 'text/plain')
  }

  return (
    <div className="flex flex-col gap-4">
      <ul
        aria-label="Recovery codes"
        className="grid grid-cols-2 gap-px overflow-hidden rounded border border-border bg-border"
      >
        {codes.map((code) => (
          <li key={code} className="bg-card px-3.5 py-2.5 font-mono text-xs tracking-wide">
            {code}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2.5">
        <Button type="button" variant="outline" size="sm" onClick={handleCopy}>
          {COPY_LABEL[copy.status]}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={handleDownload}>
          Download .txt
        </Button>
      </div>
      <CheckboxCard
        checked={saved}
        onChange={onSavedChange}
        title="I have saved them somewhere safe"
        description="We can’t show them again."
      />
    </div>
  )
}
