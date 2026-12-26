import { useId, useRef, useState, type ChangeEvent } from 'react'
import { useUpdateProfile } from '../../data/dashboard/account'
import { readPhoto } from '../../lib/read-file'
import { failureText, failureLine } from '../../lib/action-toast'
import type { Person } from '../../types/dashboard/session'
import { PersonAvatar } from '../ui/avatar-stack'
import { Button } from '../ui/button'
import { ClearableMark } from '../ui/clearable-mark'

interface PhotoPickerProps {
  person: Person & { initials: string }
  /** "Upload photo" on your account, "Add a photo" on the first-run screen. */
  uploadLabel: string
  hint: string
}

/** The person's photo with the button that replaces it; saved as soon as a file is picked. */
export function PhotoPicker({ person, uploadLabel, hint }: PhotoPickerProps) {
  const savePhoto = useUpdateProfile()
  const fileRef = useRef<HTMLInputElement>(null)
  const hintId = useId()
  const [reading, setReading] = useState(false)
  // Why the picked file wasn't sent (too large, unreadable).
  const [pickError, setPickError] = useState<string | null>(null)

  function handleUpload() {
    fileRef.current?.click()
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    savePhoto.reset()
    setPickError(null)
    setReading(true)
    try {
      savePhoto.mutate({ image: await readPhoto(file) })
    } catch (failure) {
      setPickError(failureLine(failure, 'Couldn’t read that file.'))
    } finally {
      setReading(false)
    }
  }

  function handleRemove() {
    setPickError(null)
    savePhoto.mutate({ image: null })
  }

  const busy = reading || savePhoto.isPending
  const error =
    pickError ??
    failureText(
      savePhoto.error,
      savePhoto.variables?.image === null
        ? 'Couldn’t remove your photo.'
        : 'Couldn’t save your photo.',
    )

  return (
    <div className="flex flex-wrap items-center gap-4">
      <ClearableMark
        hasImage={Boolean(person.image)}
        onClear={handleRemove}
        clearLabel="Remove photo"
        disabled={busy}
      >
        <PersonAvatar person={person} className="size-16 text-xl" />
      </ClearableMark>
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleUpload}
            disabled={busy}
            aria-describedby={hintId}
          >
            {uploadLabel}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="photo-input"
            onChange={handleFile}
          />
        </div>
        <span id={hintId} className="text-2xs text-muted-foreground">
          {hint}
        </span>
        {error && (
          <span role="alert" className="text-2xs text-status-error">
            {error}
          </span>
        )}
      </div>
    </div>
  )
}
