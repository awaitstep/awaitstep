import { encode } from 'uqr'

/** One path over every dark cell: a row of `M x y h 1 v 1 h -1 z`. */
function cellsPath(cells: boolean[][]): string {
  return cells
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')))
    .join('')
}

interface QrCodeProps {
  /** What a scan reads. */
  value: string
  /** What the picture is, for someone who can't see it. */
  label: string
}

/** A QR code drawn dark on light whatever the theme, so a phone can read it. */
export function QrCode({ value, label }: QrCodeProps) {
  const { data, size } = encode(value, { ecc: 'M', border: 2 })
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="size-40 rounded-lg bg-white"
    >
      <path d={cellsPath(data)} fill="#0A0A0A" />
    </svg>
  )
}
