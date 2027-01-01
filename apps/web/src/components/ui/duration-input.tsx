import { useEffect, useRef, useState } from 'react'
import { readDuration } from '@awaitstep/ir'
import { holdPendingEdit, releasePendingEdit } from '../../lib/pending-edits'
import { Input } from './input'
import { Select } from './select'

export const DURATION_UNITS = ['second', 'minute', 'hour', 'day'] as const
export type DurationUnit = (typeof DURATION_UNITS)[number]

const UNIT_SECONDS: Record<DurationUnit, number> = {
  second: 1,
  minute: 60,
  hour: 3600,
  day: 86400,
}

const UNIT_LABELS: Record<DurationUnit, string> = {
  second: 'sec',
  minute: 'min',
  hour: 'hours',
  day: 'days',
}

const DEFAULT_MAX_SECONDS = 365 * 86400

const UNIT_ALIASES: Record<string, DurationUnit> = {
  s: 'second',
  sec: 'second',
  secs: 'second',
  second: 'second',
  seconds: 'second',
  m: 'minute',
  min: 'minute',
  mins: 'minute',
  minute: 'minute',
  minutes: 'minute',
  h: 'hour',
  hr: 'hour',
  hrs: 'hour',
  hour: 'hour',
  hours: 'hour',
  d: 'day',
  day: 'day',
  days: 'day',
}

/** "5 minutes", "1 day", "30s": a whole amount and a unit this control can show. */
export function parseDuration(text: string): { amount: number; unit: DurationUnit } | null {
  const match = /^\s*(\d+)\s*([a-z]+)\s*$/i.exec(text)
  const alias = match?.[2]?.toLowerCase()
  // Own keys only: "5 constructor" is no unit.
  const unit = alias && Object.hasOwn(UNIT_ALIASES, alias) ? UNIT_ALIASES[alias] : undefined
  if (!match || !unit) return null
  return { amount: Number(match[1]), unit }
}

/** The text a duration is saved as: "1 minute", "5 minutes". */
export function formatDuration(amount: number, unit: DurationUnit): string {
  return `${amount} ${unit}${amount === 1 ? '' : 's'}`
}

function clampAmount(amount: number, unit: DurationUnit, maxSeconds: number): number {
  const most = Math.max(1, Math.floor(maxSeconds / UNIT_SECONDS[unit]))
  return Math.min(Math.max(1, Math.floor(amount)), most)
}

interface DurationInputProps {
  value: string
  /** The new duration text, or `''` once the amount is cleared. */
  onChange: (value: string) => void
  /** Shown while empty, and its unit is the one an empty field starts on ("5 minutes"). */
  placeholder?: string
  /** The longest duration allowed; longer amounts are lowered to it. */
  maxSeconds?: number
  disabled?: boolean
  /** Ids and `aria-*` from `FormField`, passed on to the amount. */
  id?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
  'aria-required'?: boolean
}

/**
 * A duration as an amount and a unit under one label. The amount is written
 * when it is left, the unit as soon as it is picked. A save shortcut pressed
 * while the amount is being typed writes it first.
 */
export function DurationInput({
  value,
  onChange,
  placeholder,
  maxSeconds = DEFAULT_MAX_SECONDS,
  disabled,
  ...controlProps
}: DurationInputProps) {
  const parsed = parseDuration(value)
  // A stored value this control can't show ("2 weeks", "1.5 hours", an
  // expression) stays as text, so passing over the field never rewrites it.
  // So does one it could show but a save refuses ("5 min", "30s"): shown as
  // "5 | min" it would look right, and passing over it would change nothing.
  const [asText] = useState(
    value.trim() !== '' && (parsed === null || typeof readDuration(value) === 'string'),
  )
  const hint = placeholder ? parseDuration(placeholder) : null
  const unit = parsed?.unit ?? hint?.unit ?? 'second'
  const shownAmount = parsed ? String(parsed.amount) : ''
  const [draft, setDraft] = useState(shownAmount)
  // A new value from outside (another editor, a reload) replaces the draft.
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    setSeen(value)
    setDraft(shownAmount)
  }

  function handleAmountChange(event: React.ChangeEvent<HTMLInputElement>) {
    setDraft(event.target.value)
    // ⌘S while typing writes this before it saves.
    holdPendingEdit(flush)
  }

  function handleTextChange(event: React.ChangeEvent<HTMLInputElement>) {
    onChange(event.target.value)
  }

  // Only a changed amount is written: passing over the field leaves the value as it was.
  // An amount cleared stays unset: an empty string would read as set.
  function writeAmount() {
    if (draft === shownAmount) return
    const amount = Number(draft)
    if (!draft.trim() || !Number.isFinite(amount) || amount <= 0) {
      setDraft(shownAmount)
      if (draft.trim() === '' && value !== '') onChange('')
      return
    }
    const next = formatDuration(clampAmount(amount, unit, maxSeconds), unit)
    setDraft(String(clampAmount(amount, unit, maxSeconds)))
    if (next !== value) onChange(next)
  }

  // The latest write, behind one function that stays the same while the amount waits.
  const write = useRef(writeAmount)
  write.current = writeAmount
  const [flush] = useState(() => () => write.current())

  function handleBlur() {
    releasePendingEdit(flush)
    writeAmount()
  }

  // A field that goes away has nothing left to write.
  useEffect(() => () => releasePendingEdit(flush), [flush])

  function handleUnitChange(next: string) {
    const nextUnit = next as DurationUnit
    const amount = Number(draft) > 0 ? Number(draft) : (hint?.amount ?? 1)
    const clamped = clampAmount(amount, nextUnit, maxSeconds)
    setDraft(String(clamped))
    onChange(formatDuration(clamped, nextUnit))
  }

  if (asText) {
    return (
      <Input
        {...controlProps}
        value={value}
        onChange={handleTextChange}
        placeholder={placeholder}
        disabled={disabled}
        className="font-mono"
      />
    )
  }

  return (
    <span className="flex gap-2">
      <Input
        {...controlProps}
        type="number"
        inputMode="numeric"
        min={1}
        value={draft}
        onChange={handleAmountChange}
        onBlur={handleBlur}
        placeholder={hint ? String(hint.amount) : undefined}
        disabled={disabled}
        className="w-20 shrink-0 font-mono"
      />
      <Select
        value={unit}
        onValueChange={handleUnitChange}
        options={DURATION_UNITS.map((u) => ({ value: u, label: UNIT_LABELS[u] }))}
        aria-label="Unit"
        disabled={disabled}
        className="min-w-0 flex-1"
      />
    </span>
  )
}
