import { useEffect, useRef, type ReactNode } from 'react'
import { cn } from '../../lib/utils'

export type Mood = 'waiting' | 'hi' | 'work' | 'yay' | 'sorry' | 'zz'

/** How far its pupils go, and from how near the pointer they start back to the middle. */
const LOOK = 3.4
const NEAR = 80

const BODY = '#F5F5F5'
const LIMB = '#8A8A8A'
const LINE = '#15160F'
const CHEEK = '#F08A6B'
const LIME = '#E1FF41'

/** Its header and its hands. */
const COLOURS: Record<Mood, string> = {
  waiting: LIME,
  hi: LIME,
  work: LIME,
  yay: LIME,
  sorry: '#FF8A7A',
  zz: '#9A9A9A',
}

const stroke = { fill: 'none', strokeLinecap: 'round' as const }
const line = { ...stroke, stroke: LINE, strokeWidth: 2.8 }
const lid = { ...line, strokeWidth: 3 }
const arm = { ...stroke, stroke: LIMB, strokeWidth: 5 }

const EYES = (
  <g className="lid">
    <g className="look">
      <circle cx="38" cy="54" r="5.5" fill={LINE} />
      <circle cx="39.9" cy="51.8" r="1.8" fill="#FFF" />
      <circle cx="62" cy="54" r="5.5" fill={LINE} />
      <circle cx="63.9" cy="51.8" r="1.8" fill="#FFF" />
    </g>
  </g>
)

const FRIENDLY = (
  <>
    {EYES}
    <path d="M44 64q6 6 12 0" {...line} />
  </>
)

const FACES: Record<Mood, ReactNode> = {
  waiting: FRIENDLY,
  hi: FRIENDLY,
  work: (
    <>
      {EYES}
      <path d="M46 65.5h8" {...line} />
    </>
  ),
  yay: (
    <>
      <path d="M31.5 55q6.5-8 13 0" {...lid} />
      <path d="M55.5 55q6.5-8 13 0" {...lid} />
      <path d="M42.5 62h15q-1 10-7.5 10t-7.5-10z" fill={LINE} />
    </>
  ),
  sorry: (
    <>
      {EYES}
      <path d="M30 45.5l9-3" {...line} />
      <path d="M70 45.5l-9-3" {...line} />
      <path d="M45 67.5q5-5 10 0" {...line} />
    </>
  ),
  zz: (
    <>
      <path d="M32 54q6 4.5 12 0" {...lid} />
      <path d="M56 54q6 4.5 12 0" {...lid} />
      <ellipse cx="50" cy="67" rx="2.8" ry="3.2" fill={LINE} />
    </>
  ),
}

interface CharacterProps {
  mood?: Mood
  /** Its eyes follow the mouse. */
  looks?: boolean
  /** It doesn't move at all. */
  still?: boolean
  /** Its size. */
  className: string
}

/** The Assistant itself. What it means is always said in words beside it. */
export function Character({
  mood = 'waiting',
  looks = false,
  still = false,
  className,
}: CharacterProps) {
  const ref = useRef<SVGSVGElement>(null)

  useEffect(() => {
    if (!looks) return
    let frame = 0
    function handleMove({ pointerType, clientX, clientY }: PointerEvent) {
      if (pointerType !== 'mouse' || frame !== 0) return
      frame = requestAnimationFrame(() => {
        frame = 0
        const svg = ref.current
        if (!svg) return
        const box = svg.getBoundingClientRect()
        const dx = clientX - box.left - box.width / 2
        const dy = clientY - box.top - box.height / 2
        const far = Math.hypot(dx, dy) || 1
        const reach = Math.min(1, far / NEAR) * LOOK
        svg.style.setProperty('--look-x', `${((dx / far) * reach).toFixed(2)}px`)
        svg.style.setProperty('--look-y', `${((dy / far) * reach).toFixed(2)}px`)
      })
    }
    window.addEventListener('pointermove', handleMove, { passive: true })
    return () => {
      window.removeEventListener('pointermove', handleMove)
      cancelAnimationFrame(frame)
    }
  }, [looks])

  return (
    <svg
      ref={ref}
      viewBox="0 0 100 100"
      aria-hidden="true"
      data-mood={mood}
      data-still={still || undefined}
      className={cn('assistant-character shrink-0', className)}
    >
      <g className="all">
        <rect className="foot-left" x="31" y="78" width="11" height="17" rx="5" fill={LIMB} />
        <rect className="foot-right" x="58" y="78" width="11" height="17" rx="5" fill={LIMB} />
        <g className="hand-left">
          <path d="M17 54q-10 2-12 14" {...arm} />
          <circle cx="5" cy="68" r="5.5" fill={COLOURS[mood]} />
        </g>
        <g className="hand-right">
          <path d="M83 54q10 2 12 14" {...arm} />
          <circle cx="95" cy="68" r="5.5" fill={COLOURS[mood]} />
        </g>
        {/* Its edge shows on a light page only: there its body is the page's colour. */}
        <rect
          x="14"
          y="20"
          width="72"
          height="62"
          rx="14"
          fill={BODY}
          className="stroke-border dark:stroke-none"
        />
        <path d="M14 38V34a14 14 0 0 1 14-14h44a14 14 0 0 1 14 14v4z" fill={COLOURS[mood]} />
        <circle cx="26" cy="29" r="3" fill={LINE} />
        <rect
          className="bar"
          x="34"
          y="27"
          width="26"
          height="4"
          rx="2"
          fill={LINE}
          opacity="0.7"
        />
        {FACES[mood]}
        <ellipse cx="27" cy="63" rx="4.5" ry="2.7" fill={CHEEK} opacity="0.6" />
        <ellipse cx="73" cy="63" rx="4.5" ry="2.7" fill={CHEEK} opacity="0.6" />
      </g>
      {mood === 'zz' && (
        <g className="fill-muted-foreground font-bold">
          <text className="z" x="88" y="22" fontSize="14">
            z
          </text>
          <text className="z late" x="97" y="10" fontSize="10">
            z
          </text>
        </g>
      )}
    </svg>
  )
}
